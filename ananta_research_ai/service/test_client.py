"""
ANANTA RESEARCH AI v1.1 - Hardened Service & Security Verification Suite
========================================================================
Tests all FastAPI endpoints, security headers, Pydantic input bounds,
SymPy injection/DoS protection, and v1.1 model inference.
"""

import sys
import json
import time
from pathlib import Path

if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass

BASE_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE_DIR))


def run_inprocess_verification():
    from fastapi.testclient import TestClient
    import importlib.util

    spec = importlib.util.spec_from_file_location("app_mod", str(BASE_DIR / "service" / "app.py"))
    app_mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(app_mod)

    with TestClient(app_mod.app) as client:
        print(">>> 1. Testing /health & Security Headers...")
        r = client.get("/health")
        assert r.status_code == 200, f"Unexpected status: {r.status_code}"
        assert r.headers.get("X-Content-Type-Options") == "nosniff"
        assert r.headers.get("X-Frame-Options") == "DENY"
        h_data = r.json()
        print("Health:", json.dumps(h_data, indent=2))
        assert h_data["is_loaded"] is True

        print("\n>>> 2. Testing /v1/verify_math (LaTeX & Symbolic Identity)...")
        r_math = client.post(
            "/v1/verify_math",
            json={
                "text": (
                    r"\[ Re = \frac{1000 \times 2 \times 0.005}{0.001} = 10000 \] "
                    r"and $$(3x + 4y)^2 - (3x - 4y)^2 = 48xy$$"
                )
            },
        )
        assert r_math.status_code == 200
        m_data = r_math.json()
        print("Math Audit:", json.dumps(m_data, indent=2))
        assert m_data["valid_syntax_count"] == 2
        assert m_data["verified_equalities_count"] == 2

        print("\n>>> 3. Testing /v1/verify_math Security Guards (Injection & Exponent Bomb)...")
        r_atk = client.post(
            "/v1/verify_math",
            json={"text": r"$$__import__('os').system('calc')$$ and $$9**9**9$$ and $$x**50000$$"},
        )
        assert r_atk.status_code == 200
        atk_data = r_atk.json()
        print("Blocked Attacks:", json.dumps(atk_data, indent=2))
        assert atk_data["valid_syntax_count"] == 0

        print("\n>>> 4. Testing Pydantic Endpoint Validation Bounds...")
        r_bad = client.post(
            "/v1/chat/completions",
            json={"messages": [{"role": "user", "content": "Hi"}], "max_tokens": 99999},
        )
        print("Over-limit max_tokens status:", r_bad.status_code)
        assert r_bad.status_code == 422

        print("\n>>> 5. Testing /v1/chat/completions (v1.1 Grounded Generation)...")
        r_chat = client.post(
            "/v1/chat/completions",
            json={
                "messages": [
                    {
                        "role": "user",
                        "content": (
                            "Calculate the Reynolds number (Re) for a fluid with density \\rho = 1000 kg/m^3, "
                            "dynamic viscosity \\mu = 0.001 Pa\\cdot s, velocity v = 0.5 m/s, and diameter D = 0.002 m."
                        ),
                    }
                ],
                "temperature": 0.1,
                "max_tokens": 140,
                "verify_math": True,
            },
        )
        assert r_chat.status_code == 200
        c_data = r_chat.json()
        print("Usage & Speed:", json.dumps(c_data["usage"], indent=2))
        print("Source Grounding Audit:", json.dumps(c_data["source_grounding_audit"], indent=2))
        print("Generated Output Preview:\n", c_data["choices"][0]["message"]["content"][:400])

        print("\n[SUCCESS] All ANANTA RESEARCH AI v1.1 service & security checks passed!")


if __name__ == "__main__":
    run_inprocess_verification()
