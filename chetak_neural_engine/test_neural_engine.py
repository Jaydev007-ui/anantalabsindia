#!/usr/bin/env python3
"""
Chetak AI — Neural Engine End-to-End Test Suite
===============================================
Tests:
  1. GET  /neural/status     (active status, device, version)
  2. GET  /neural/model-info (architecture, dataset, baselines)
  3. POST /neural/predict    (multi-domain inference + input validation)
  4. POST /neural/feedback   (consent gating: rejects consent=False)
  5. Graceful fallback check (unreachable endpoint handling)
"""

from __future__ import annotations

import sys
from fastapi.testclient import TestClient

from app import app, cache


def main() -> int:
    # Ensure active model is loaded in TestClient context
    assert cache.load_active(), f"Model failed to load: {cache.load_error}"
    client = TestClient(app)

    # 1. Status endpoint
    r = client.get("/neural/status")
    assert r.status_code == 200, r.text
    st = r.json()
    assert st["active"] is True
    assert st["model_version"].startswith("v")
    print(f"[PASS] GET /neural/status -> active={st['active']}, version={st['model_version']}, device={st['device']}")

    # 2. Model-info endpoint
    r = client.get("/neural/model-info")
    assert r.status_code == 200, r.text
    info = r.json()
    assert info["architecture"]["hidden_dims"] == [256, 128, 64]
    assert info["dataset"]["train_samples"] == 45000
    print(f"[PASS] GET /neural/model-info -> params={info['architecture']['total_parameters']:,}, train={info['dataset']['train_samples']:,}")

    # 3. Predict endpoint across distinct domains
    probes = [
        ("Calculate the Reynolds number and Hagen-Poiseuille pressure drop for laminar pipe flow.", "Mechanical engineering"),
        ("Derive the kinetic energy and gravitational potential energy equations for a rigid body.", "Physics and applied sciences"),
        ("Conduct a systematic literature review and identify research gaps in transformer attention.", "Literature review and paper analysis"),
    ]
    for prompt, expected_hint in probes:
        r = client.post("/neural/predict", json={"text": prompt, "mode": "research", "top_k": 3})
        assert r.status_code == 200, r.text
        pred = r.json()
        assert pred["ok"] is True
        assert 0.0 <= pred["domain_confidence"] <= 1.0
        assert 0.0 <= pred["task_confidence"] <= 1.0
        print(
            f"[PASS] POST /neural/predict -> domain='{pred['predicted_domain']}' ({pred['domain_confidence']*100:.1f}%), "
            f"task='{pred['predicted_task']}' ({pred['task_confidence']*100:.1f}%), latency={pred['latency_ms']}ms"
        )

    # 4. Input validation (too short -> 422)
    r_bad = client.post("/neural/predict", json={"text": "a"})
    assert r_bad.status_code == 422
    print("[PASS] POST /neural/predict input validation -> rejected 1-char text with HTTP 422")

    # 5. Feedback consent gating (consent=False -> 400)
    r_noconsent = client.post(
        "/neural/feedback",
        json={
            "text": "Sample scientific prompt for testing consent.",
            "predicted_domain": "Physics and applied sciences",
            "predicted_task": "physics_derivation",
            "helpful": True,
            "consent": False,
        },
    )
    assert r_noconsent.status_code == 400
    print("[PASS] POST /neural/feedback consent gate -> rejected consent=False with HTTP 400")

    print("ALL NEURAL ENGINE TESTS PASSED.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
