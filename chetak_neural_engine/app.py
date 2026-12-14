"""
Chetak AI — FastAPI Neural Intelligence Service
===============================================
Lightweight, independently maintainable PyTorch neural inference server.
Runs alongside Chetak's existing LLM infrastructure (default port 8001).

Endpoints:
  - POST /neural/predict     : Neural domain & research-task inference + routing advice
  - GET  /neural/status      : Live health, device, active version, latency stats
  - GET  /neural/model-info  : Architecture, parameters, metrics, baseline comparison
  - POST /neural/feedback    : Optional consent-gated feedback capture (offline learning)
"""

from __future__ import annotations

import json
import logging
import os
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

import numpy as np
import torch
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from feedback import feedback_counts, record_consented_feedback
from model import ChetakScientificMLP
from preprocessing import ScientificTextPreprocessor

logging.basicConfig(
    level=os.environ.get("CHETAK_NEURAL_LOG_LEVEL", "INFO"),
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("chetak.neural")

ENGINE_DIR = Path(__file__).resolve().parent
ARTIFACTS_DIR = ENGINE_DIR / "artifacts"
REGISTRY_PATH = ARTIFACTS_DIR / "registry.json"
NEURAL_API_KEY = os.environ.get("CHETAK_NEURAL_API_KEY", "").strip()

ALLOWED_ORIGINS = [
    o.strip()
    for o in os.environ.get(
        "CHETAK_NEURAL_ALLOWED_ORIGINS",
        "http://localhost:3000,http://127.0.0.1:3000",
    ).split(",")
    if o.strip()
]


def verify_api_key(x_neural_api_key: Optional[str] = Header(default=None)) -> None:
    """Protect internal endpoints when CHETAK_NEURAL_API_KEY is configured."""
    if not NEURAL_API_KEY:
        return
    if not x_neural_api_key or x_neural_api_key.strip() != NEURAL_API_KEY:
        raise HTTPException(status_code=401, detail="Invalid or missing X-Neural-API-Key header.")


class PredictRequest(BaseModel):
    text: str = Field(..., min_length=2, max_length=12000, description="User scientific query or context.")
    mode: str = Field(default="general", max_length=64)
    top_k: int = Field(default=3, ge=1, le=5)


class FeedbackRequest(BaseModel):
    text: str = Field(..., min_length=2, max_length=4000)
    predicted_domain: str = Field(..., min_length=1, max_length=120)
    predicted_task: str = Field(..., min_length=1, max_length=120)
    corrected_domain: Optional[str] = Field(default=None, max_length=120)
    corrected_task: Optional[str] = Field(default=None, max_length=120)
    helpful: bool = True
    consent: bool = Field(..., description="Must be true to store optional feedback.")
    notes: str = Field(default="", max_length=500)


class NeuralModelCache:
    """Loads and caches the active validated PyTorch MLP checkpoint + preprocessor."""

    def __init__(self) -> None:
        self.device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        self.model: Optional[ChetakScientificMLP] = None
        self.preprocessor: Optional[ScientificTextPreprocessor] = None
        self.version: str = "unloaded"
        self.metadata: Dict[str, Any] = {}
        self.loaded_at_epoch: Optional[float] = None
        self.request_count: int = 0
        self.total_latency_ms: float = 0.0
        self.load_error: Optional[str] = None

    def load_active(self) -> bool:
        try:
            if not REGISTRY_PATH.exists():
                self.load_error = "No trained model registry found. Run: python chetak_neural_engine/train.py"
                logger.warning(self.load_error)
                return False

            registry = json.loads(REGISTRY_PATH.read_text(encoding="utf-8"))
            active_ver = registry.get("active_version")
            if not active_ver:
                self.load_error = "Registry has no active_version."
                return False

            ver_dir = ARTIFACTS_DIR / active_ver
            ckpt_path = ver_dir / "model.pt"
            prep_path = ver_dir / "preprocessor.joblib"
            meta_path = ver_dir / "metadata.json"

            if not (ckpt_path.exists() and prep_path.exists() and meta_path.exists()):
                self.load_error = f"Incomplete artifact bundle in {ver_dir}"
                return False

            meta = json.loads(meta_path.read_text(encoding="utf-8"))
            prep = ScientificTextPreprocessor.load(prep_path)
            ckpt = torch.load(ckpt_path, map_location=self.device, weights_only=True)

            model = ChetakScientificMLP(
                input_dim=int(meta["architecture"]["input_dim"]),
                num_domains=int(meta["architecture"]["num_domains"]),
                num_tasks=int(meta["architecture"]["num_tasks"]),
                hidden_dims=tuple(meta["architecture"]["hidden_dims"]),
                dropouts=tuple(meta["architecture"]["dropouts"]),
            )
            model.load_state_dict(ckpt)
            model.to(self.device)
            model.eval()

            self.model = model
            self.preprocessor = prep
            self.version = active_ver
            self.metadata = meta
            self.loaded_at_epoch = time.time()
            self.load_error = None
            logger.info("Loaded Chetak Neural Engine %s on %s", active_ver, self.device)
            return True
        except Exception as exc:
            self.load_error = str(exc)
            logger.exception("Failed to load neural model: %s", exc)
            return False

    @property
    def is_ready(self) -> bool:
        return self.model is not None and self.preprocessor is not None

    def predict(self, text: str, top_k: int = 3) -> Dict[str, Any]:
        if not self.is_ready or self.model is None or self.preprocessor is None:
            raise RuntimeError(self.load_error or "Neural model is not loaded.")

        t0 = time.perf_counter()
        features = self.preprocessor.transform_texts([text])
        tensor = torch.from_numpy(features).to(self.device)

        with torch.inference_mode():
            dom_logits, task_logits = self.model(tensor)
            dom_probs = torch.softmax(dom_logits, dim=-1).squeeze(0).cpu().numpy()
            task_probs = torch.softmax(task_logits, dim=-1).squeeze(0).cpu().numpy()

        dom_classes = self.preprocessor.domain_classes
        task_classes = self.preprocessor.task_classes

        top_dom_idx = np.argsort(dom_probs)[::-1][:top_k]
        top_task_idx = np.argsort(task_probs)[::-1][:top_k]

        top_domains = [
            {"label": dom_classes[int(i)], "confidence": round(float(dom_probs[int(i)]), 4)}
            for i in top_dom_idx
        ]
        top_tasks = [
            {"label": task_classes[int(i)], "confidence": round(float(task_probs[int(i)]), 4)}
            for i in top_task_idx
        ]

        primary_domain = top_domains[0]["label"]
        domain_conf = top_domains[0]["confidence"]
        primary_task = top_tasks[0]["label"]
        task_conf = top_tasks[0]["confidence"]

        # Derive actionable hybrid-coordination signals for the LLM
        math_tasks = {"physics_derivation", "mathematics_reasoning", "engineering_calculation", "chemistry_derivation"}
        lit_tasks = {"literature_review", "research_gap_discovery", "hypothesis_generation", "research_methodology"}
        recommended_signals = {
            "prioritize_mathematical_rigor": primary_task in math_tasks,
            "prioritize_literature_grounding": primary_task in lit_tasks,
            "confidence_tier": "high" if min(domain_conf, task_conf) >= 0.70 else ("medium" if min(domain_conf, task_conf) >= 0.45 else "low"),
        }

        latency_ms = round((time.perf_counter() - t0) * 1000.0, 3)
        self.request_count += 1
        self.total_latency_ms += latency_ms

        return {
            "model_version": self.version,
            "device": str(self.device),
            "latency_ms": latency_ms,
            "predicted_domain": primary_domain,
            "domain_confidence": domain_conf,
            "top_domains": top_domains,
            "predicted_task": primary_task,
            "task_confidence": task_conf,
            "top_tasks": top_tasks,
            "coordination_signals": recommended_signals,
        }


cache = NeuralModelCache()

app = FastAPI(
    title="Chetak AI — Neural Intelligence Engine",
    version="1.0.0",
    description="Lightweight PyTorch MLP inference service operating alongside Chetak AI's LLM layer.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


@app.on_event("startup")
def _startup() -> None:
    cache.load_active()


@app.get("/neural/status")
def neural_status() -> Dict[str, Any]:
    avg_lat = round(cache.total_latency_ms / cache.request_count, 3) if cache.request_count > 0 else 0.0
    return {
        "active": cache.is_ready,
        "status": "active" if cache.is_ready else "degraded",
        "model_version": cache.version,
        "device": str(cache.device),
        "cuda_available": bool(torch.cuda.is_available()),
        "requests_served": cache.request_count,
        "mean_latency_ms": avg_lat,
        "feedback_store": feedback_counts(),
        "error": cache.load_error,
    }


@app.get("/neural/model-info", dependencies=[Depends(verify_api_key)])
def neural_model_info() -> Dict[str, Any]:
    if not cache.is_ready:
        raise HTTPException(status_code=503, detail=cache.load_error or "Neural model not loaded.")
    return {
        "model_version": cache.version,
        "device": str(cache.device),
        "architecture": cache.metadata.get("architecture", {}),
        "dataset": cache.metadata.get("dataset", {}),
        "evaluation": cache.metadata.get("evaluation", {}),
        "baselines": cache.metadata.get("baselines", {}),
        "trained_at_utc": cache.metadata.get("trained_at_utc"),
        "feedback_store": feedback_counts(),
    }


@app.post("/neural/predict", dependencies=[Depends(verify_api_key)])
def neural_predict(req: PredictRequest) -> Dict[str, Any]:
    if not cache.is_ready:
        raise HTTPException(status_code=503, detail=cache.load_error or "Neural model not loaded.")
    try:
        result = cache.predict(req.text, top_k=req.top_k)
        return {"ok": True, "mode": req.mode, **result}
    except Exception as exc:
        logger.exception("Neural prediction error: %s", exc)
        raise HTTPException(status_code=500, detail="Neural inference failed.")


@app.post("/neural/feedback", dependencies=[Depends(verify_api_key)])
def neural_feedback(req: FeedbackRequest) -> Dict[str, Any]:
    if not req.consent:
        raise HTTPException(status_code=400, detail="Explicit consent=true is required to store feedback.")
    rec = record_consented_feedback(
        text=req.text,
        predicted_domain=req.predicted_domain,
        predicted_task=req.predicted_task,
        corrected_domain=req.corrected_domain,
        corrected_task=req.corrected_task,
        helpful=req.helpful,
        consent=req.consent,
        notes=req.notes,
    )
    return {
        "ok": True,
        "stored": True,
        "feedback_id": rec["feedback_id"],
        "approval_status": rec["approval_status"],
        "note": "Stored for offline human review prior to any model retraining.",
    }


if __name__ == "__main__":
    import uvicorn
    port = int(os.environ.get("CHETAK_NEURAL_PORT", "8001"))
    host = os.environ.get("CHETAK_NEURAL_HOST", "127.0.0.1")
    uvicorn.run(app, host=host, port=port, log_level="info")
