#!/usr/bin/env python3
"""
Chetak AI — Offline Neural Network Training, Baseline Comparison & Gated Promotion
==================================================================================
Trains the dual-head PyTorch MLP (`Input -> 256 -> 128 -> 64 -> Domain + Task`)
on the verified Chetak scientific corpus (`train_50k.jsonl`, `val_50k.jsonl`,
`test_50k.jsonl`) and evaluates strictly disjoint generalization on
`chetak_v1_2_benchmark_200.jsonl`.

Also supports controlled offline retraining:
  - Merges human-approved examples from `feedback_store/approved_examples.jsonl`.
  - Benchmarks against simple scikit-learn baselines (LogisticRegression & LinearSVC).
  - Measures inference latency (ms) on CPU and GPU (if CUDA available).
  - Promotes a new model version ONLY if combined validation Macro-F1 >= active version.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Tuple

import numpy as np
import torch
import torch.nn as nn
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, f1_score
from sklearn.svm import LinearSVC
from torch.utils.data import DataLoader, TensorDataset

from feedback import load_approved_examples
from model import ChetakScientificMLP
from preprocessing import ScientificTextPreprocessor

ENGINE_DIR = Path(__file__).resolve().parent
REPO_ROOT = ENGINE_DIR.parent
DATA_DIR = REPO_ROOT / "ananta_research_ai" / "data"
PROCESSED_DIR = DATA_DIR / "processed"
BENCHMARK_FILE = DATA_DIR / "benchmark" / "chetak_v1_2_benchmark_200.jsonl"
ARTIFACTS_DIR = ENGINE_DIR / "artifacts"
REGISTRY_PATH = ARTIFACTS_DIR / "registry.json"


def load_jsonl_split(path: Path) -> Tuple[List[str], List[str], List[str]]:
    if not path.exists():
        raise FileNotFoundError(f"Required dataset file missing: {path}")
    texts, domains, tasks = [], [], []
    with path.open("r", encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            obj = json.loads(line)
            instr = str(obj.get("instruction", "")).strip()
            inp = str(obj.get("input", "")).strip()
            combined = f"{instr} {inp}".strip() if inp else instr
            dom = str(obj.get("domain", "")).strip()
            task = str(obj.get("task_type", "")).strip()
            if combined and dom and task:
                texts.append(combined)
                domains.append(dom)
                tasks.append(task)
    return texts, domains, tasks


def evaluate_mlp(
    model: ChetakScientificMLP,
    X: np.ndarray,
    y_dom: np.ndarray,
    y_task: np.ndarray,
    device: torch.device,
    batch_size: int = 512,
) -> Dict[str, float]:
    model.eval()
    dom_preds, task_preds = [], []
    with torch.inference_mode():
        for i in range(0, len(X), batch_size):
            xb = torch.from_numpy(X[i : i + batch_size]).to(device)
            dl, tl = model(xb)
            dom_preds.append(dl.argmax(dim=-1).cpu().numpy())
            task_preds.append(tl.argmax(dim=-1).cpu().numpy())
    p_dom = np.concatenate(dom_preds)
    p_task = np.concatenate(task_preds)
    dom_acc = float(accuracy_score(y_dom, p_dom))
    dom_f1 = float(f1_score(y_dom, p_dom, average="macro", zero_division=0))
    task_acc = float(accuracy_score(y_task, p_task))
    task_f1 = float(f1_score(y_task, p_task, average="macro", zero_division=0))
    return {
        "domain_accuracy": round(dom_acc, 4),
        "domain_macro_f1": round(dom_f1, 4),
        "task_accuracy": round(task_acc, 4),
        "task_macro_f1": round(task_f1, 4),
        "combined_macro_f1": round((dom_f1 + task_f1) / 2.0, 4),
    }


def benchmark_single_inference_latency(
    model: ChetakScientificMLP,
    preprocessor: ScientificTextPreprocessor,
    sample_texts: List[str],
    device: torch.device,
) -> Dict[str, float]:
    model.eval()
    # Warmup
    _ = preprocessor.transform_texts([sample_texts[0]])
    times_ms: List[float] = []
    with torch.inference_mode():
        for txt in sample_texts[:100]:
            t0 = time.perf_counter()
            feats = preprocessor.transform_texts([txt])
            xb = torch.from_numpy(feats).to(device)
            _ = model(xb)
            if device.type == "cuda":
                torch.cuda.synchronize()
            times_ms.append((time.perf_counter() - t0) * 1000.0)
    arr = np.array(times_ms, dtype=np.float64)
    return {
        "mean_ms": round(float(arr.mean()), 3),
        "p50_ms": round(float(np.percentile(arr, 50)), 3),
        "p95_ms": round(float(np.percentile(arr, 95)), 3),
        "device": str(device),
    }


def next_version_tag(registry: Dict[str, Any]) -> str:
    versions = registry.get("versions", [])
    if not versions:
        return "v1.0.0"
    last = versions[-1]["version"].lstrip("v").split(".")
    major, minor, patch = int(last[0]), int(last[1]), int(last[2])
    return f"v{major}.{minor}.{patch + 1}"


def main() -> int:
    parser = argparse.ArgumentParser(description="Train and benchmark Chetak Neural Engine MLP.")
    parser.add_argument("--epochs", type=int, default=18)
    parser.add_argument("--batch-size", type=int, default=256)
    parser.add_argument("--lr", type=float, default=1.5e-3)
    parser.add_argument("--svd-dim", type=int, default=256)
    parser.add_argument("--max-features", type=int, default=12000)
    parser.add_argument("--include-feedback", action="store_true", help="Include human-approved feedback examples.")
    args = parser.parse_args()

    t_start = time.perf_counter()
    torch.manual_seed(42)
    np.random.seed(42)

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    print(f"[Chetak Neural Train] Device: {device} | PyTorch: {torch.__version__}")

    # 1. Load real verified splits
    tr_texts, tr_doms, tr_tasks = load_jsonl_split(PROCESSED_DIR / "train_50k.jsonl")
    va_texts, va_doms, va_tasks = load_jsonl_split(PROCESSED_DIR / "val_50k.jsonl")
    te_texts, te_doms, te_tasks = load_jsonl_split(PROCESSED_DIR / "test_50k.jsonl")

    approved_used = 0
    if args.include_feedback:
        approved = load_approved_examples()
        valid_doms = set(tr_doms)
        valid_tasks = set(tr_tasks)
        for row in approved:
            if row["domain"] in valid_doms and row["task_type"] in valid_tasks:
                tr_texts.append(row["text"])
                tr_doms.append(row["domain"])
                tr_tasks.append(row["task_type"])
                approved_used += 1
        print(f"[Chetak Neural Train] Included {approved_used} human-approved feedback examples.")

    print(f"[Chetak Neural Train] Loaded splits — Train: {len(tr_texts):,} | Val: {len(va_texts):,} | Test: {len(te_texts):,}")

    # 2. Fit scikit-learn TF-IDF + SVD feature pipeline on Train ONLY (zero leakage)
    print(f"[Chetak Neural Train] Fitting TF-IDF (max_features={args.max_features}) + TruncatedSVD (dim={args.svd_dim})...")
    t_prep = time.perf_counter()
    prep = ScientificTextPreprocessor(max_features=args.max_features, svd_dim=args.svd_dim, random_state=42)
    X_tr, y_tr_dom, y_tr_task = prep.fit_transform(tr_texts, tr_doms, tr_tasks)
    X_va = prep.transform_texts(va_texts)
    y_va_dom, y_va_task = prep.transform_labels(va_doms, va_tasks)
    X_te = prep.transform_texts(te_texts)
    y_te_dom, y_te_task = prep.transform_labels(te_doms, te_tasks)
    print(f"[Chetak Neural Train] Feature pipeline ready in {time.perf_counter() - t_prep:.1f}s | dim={prep.output_dim}")

    # Optional disjoint 200-question benchmark
    has_bench200 = BENCHMARK_FILE.exists()
    X_b200, y_b200_dom, y_b200_task = None, None, None
    b200_count = 0
    if has_bench200:
        b_texts, b_doms, b_tasks = load_jsonl_split(BENCHMARK_FILE)
        known_dom = set(prep.domain_classes)
        known_task = set(prep.task_classes)
        filt = [(t, d, k) for t, d, k in zip(b_texts, b_doms, b_tasks) if d in known_dom and k in known_task]
        if filt:
            bt, bd, bk = zip(*filt)
            X_b200 = prep.transform_texts(list(bt))
            y_b200_dom, y_b200_task = prep.transform_labels(list(bd), list(bk))
            b200_count = len(bt)

    # 3. Train simple scikit-learn baselines on the exact same features
    print("[Chetak Neural Train] Benchmarking scikit-learn baselines (LogisticRegression & LinearSVC)...")
    baselines: Dict[str, Any] = {}

    t_lr = time.perf_counter()
    lr_dom = LogisticRegression(max_iter=300, C=2.0)
    lr_dom.fit(X_tr, y_tr_dom)
    lr_task = LogisticRegression(max_iter=300, C=2.0)
    lr_task.fit(X_tr, y_tr_task)
    lr_te_dom_p = lr_dom.predict(X_te)
    lr_te_task_p = lr_task.predict(X_te)
    baselines["logistic_regression"] = {
        "train_time_s": round(time.perf_counter() - t_lr, 2),
        "test_domain_accuracy": round(float(accuracy_score(y_te_dom, lr_te_dom_p)), 4),
        "test_domain_macro_f1": round(float(f1_score(y_te_dom, lr_te_dom_p, average="macro", zero_division=0)), 4),
        "test_task_accuracy": round(float(accuracy_score(y_te_task, lr_te_task_p)), 4),
        "test_task_macro_f1": round(float(f1_score(y_te_task, lr_te_task_p, average="macro", zero_division=0)), 4),
    }

    t_svc = time.perf_counter()
    svc_dom = LinearSVC(C=1.0, random_state=42)
    svc_dom.fit(X_tr, y_tr_dom)
    svc_task = LinearSVC(C=1.0, random_state=42)
    svc_task.fit(X_tr, y_tr_task)
    svc_te_dom_p = svc_dom.predict(X_te)
    svc_te_task_p = svc_task.predict(X_te)
    baselines["linear_svc"] = {
        "train_time_s": round(time.perf_counter() - t_svc, 2),
        "test_domain_accuracy": round(float(accuracy_score(y_te_dom, svc_te_dom_p)), 4),
        "test_domain_macro_f1": round(float(f1_score(y_te_dom, svc_te_dom_p, average="macro", zero_division=0)), 4),
        "test_task_accuracy": round(float(accuracy_score(y_te_task, svc_te_task_p)), 4),
        "test_task_macro_f1": round(float(f1_score(y_te_task, svc_te_task_p, average="macro", zero_division=0)), 4),
    }
    print(f"  Baseline LogisticRegression Test Dom Acc: {baselines['logistic_regression']['test_domain_accuracy']:.4f} | Task Acc: {baselines['logistic_regression']['test_task_accuracy']:.4f}")
    print(f"  Baseline LinearSVC          Test Dom Acc: {baselines['linear_svc']['test_domain_accuracy']:.4f} | Task Acc: {baselines['linear_svc']['test_task_accuracy']:.4f}")

    # 4. Train PyTorch Dual-Head MLP (Input -> 256 -> 128 -> 64 -> Outputs)
    model = ChetakScientificMLP(
        input_dim=prep.output_dim,
        num_domains=len(prep.domain_classes),
        num_tasks=len(prep.task_classes),
        hidden_dims=(256, 128, 64),
        dropouts=(0.25, 0.20, 0.15),
    ).to(device)

    train_ds = TensorDataset(
        torch.from_numpy(X_tr),
        torch.from_numpy(y_tr_dom),
        torch.from_numpy(y_tr_task),
    )
    train_loader = DataLoader(train_ds, batch_size=args.batch_size, shuffle=True)

    criterion = nn.CrossEntropyLoss()
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=args.epochs)

    best_val_f1 = -1.0
    best_state = None
    history: List[Dict[str, float]] = []

    print(f"[Chetak Neural Train] Training PyTorch MLP ({model.parameter_summary()['total_parameters']:,} params) for {args.epochs} epochs...")
    t_mlp = time.perf_counter()
    for epoch in range(1, args.epochs + 1):
        model.train()
        running_loss = 0.0
        for xb, yd, yt in train_loader:
            xb = xb.to(device)
            yd = yd.to(device)
            yt = yt.to(device)
            optimizer.zero_grad(set_to_none=True)
            dl, tl = model(xb)
            loss = criterion(dl, yd) + criterion(tl, yt)
            loss.backward()
            optimizer.step()
            running_loss += float(loss.item()) * len(xb)
        scheduler.step()

        train_loss = round(running_loss / len(X_tr), 4)
        val_metrics = evaluate_mlp(model, X_va, y_va_dom, y_va_task, device)
        history.append({"epoch": epoch, "train_loss": train_loss, **val_metrics})

        if val_metrics["combined_macro_f1"] > best_val_f1:
            best_val_f1 = val_metrics["combined_macro_f1"]
            best_state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}

        if epoch in {1, 5, 10, 15, args.epochs}:
            print(
                f"  Epoch {epoch:02d}/{args.epochs} | Loss={train_loss:.4f} | "
                f"Val Dom Acc={val_metrics['domain_accuracy']:.4f} | Val Task Acc={val_metrics['task_accuracy']:.4f} | "
                f"Val Combined F1={val_metrics['combined_macro_f1']:.4f}"
            )

    mlp_train_s = round(time.perf_counter() - t_mlp, 2)
    assert best_state is not None
    model.load_state_dict(best_state)
    model.to(device)

    val_final = evaluate_mlp(model, X_va, y_va_dom, y_va_task, device)
    test_final = evaluate_mlp(model, X_te, y_te_dom, y_te_task, device)
    b200_final = (
        evaluate_mlp(model, X_b200, y_b200_dom, y_b200_task, device)
        if X_b200 is not None and y_b200_dom is not None and y_b200_task is not None
        else None
    )

    latency_gpu_or_active = benchmark_single_inference_latency(model, prep, te_texts, device)
    # Also measure CPU inference latency explicitly
    model_cpu = ChetakScientificMLP(
        input_dim=prep.output_dim,
        num_domains=len(prep.domain_classes),
        num_tasks=len(prep.task_classes),
        hidden_dims=(256, 128, 64),
        dropouts=(0.25, 0.20, 0.15),
    )
    model_cpu.load_state_dict(best_state)
    latency_cpu = benchmark_single_inference_latency(model_cpu, prep, te_texts, torch.device("cpu"))

    # 5. Versioned Registry & Gated Promotion
    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
    if REGISTRY_PATH.exists():
        registry = json.loads(REGISTRY_PATH.read_text(encoding="utf-8"))
    else:
        registry = {"active_version": None, "active_val_combined_f1": -1.0, "versions": []}

    ver = next_version_tag(registry)
    ver_dir = ARTIFACTS_DIR / ver
    ver_dir.mkdir(parents=True, exist_ok=True)

    torch.save(best_state, ver_dir / "model.pt")
    prep.save(ver_dir / "preprocessor.joblib")

    prev_best_f1 = float(registry.get("active_val_combined_f1", -1.0))
    promoted = val_final["combined_macro_f1"] >= prev_best_f1

    metadata = {
        "version": ver,
        "trained_at_utc": datetime.now(timezone.utc).isoformat(),
        "promoted_to_active": promoted,
        "training_duration_s": round(time.perf_counter() - t_start, 2),
        "mlp_train_time_s": mlp_train_s,
        "device_used": str(device),
        "architecture": {
            "type": "Dual-Head Multi-Layer Perceptron (ChetakScientificMLP)",
            "input_dim": prep.output_dim,
            "hidden_dims": [256, 128, 64],
            "activation": "ReLU",
            "normalization": "BatchNorm1d",
            "dropouts": [0.25, 0.20, 0.15],
            "num_domains": len(prep.domain_classes),
            "num_tasks": len(prep.task_classes),
            "domain_classes": prep.domain_classes,
            "task_classes": prep.task_classes,
            **model.parameter_summary(),
        },
        "dataset": {
            "source": "CHETAK-v1.2-Scientific-50K-Verified (train_50k / val_50k / test_50k)",
            "train_samples": len(tr_texts),
            "val_samples": len(va_texts),
            "test_samples": len(te_texts),
            "disjoint_benchmark_samples": b200_count,
            "approved_feedback_samples_included": approved_used,
        },
        "evaluation": {
            "validation": val_final,
            "test": test_final,
            "disjoint_benchmark_200": b200_final,
            "latency_active_device": latency_gpu_or_active,
            "latency_cpu": latency_cpu,
        },
        "baselines": baselines,
        "training_history": history,
    }
    (ver_dir / "metadata.json").write_text(json.dumps(metadata, indent=2), encoding="utf-8")

    registry["versions"].append({
        "version": ver,
        "trained_at_utc": metadata["trained_at_utc"],
        "val_combined_macro_f1": val_final["combined_macro_f1"],
        "test_domain_accuracy": test_final["domain_accuracy"],
        "test_task_accuracy": test_final["task_accuracy"],
        "promoted": promoted,
    })
    if promoted:
        registry["active_version"] = ver
        registry["active_val_combined_f1"] = val_final["combined_macro_f1"]
    REGISTRY_PATH.write_text(json.dumps(registry, indent=2), encoding="utf-8")

    print("=" * 76)
    print(f"[DONE] Saved {ver} | Promoted to Active: {promoted} (Val Combined F1: {val_final['combined_macro_f1']:.4f})")
    print(f"  Test Split  -> Dom Acc: {test_final['domain_accuracy']:.4f} (F1 {test_final['domain_macro_f1']:.4f}) | Task Acc: {test_final['task_accuracy']:.4f} (F1 {test_final['task_macro_f1']:.4f})")
    if b200_final:
        print(f"  Bench-200   -> Dom Acc: {b200_final['domain_accuracy']:.4f} (F1 {b200_final['domain_macro_f1']:.4f}) | Task Acc: {b200_final['task_accuracy']:.4f} (F1 {b200_final['task_macro_f1']:.4f})")
    print(f"  Latency CPU -> mean={latency_cpu['mean_ms']}ms, p95={latency_cpu['p95_ms']}ms")
    print(f"  Latency GPU -> mean={latency_gpu_or_active['mean_ms']}ms, p95={latency_gpu_or_active['p95_ms']}ms ({latency_gpu_or_active['device']})")
    print("=" * 76)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
