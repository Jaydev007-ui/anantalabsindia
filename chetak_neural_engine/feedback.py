"""
Chetak AI — Controlled Offline Feedback & Learning Store
========================================================
Stores optional user feedback ONLY with explicit user consent.
Examples are quarantined in `pending_feedback.jsonl` and must be reviewed and
promoted to `approved_examples.jsonl` before offline retraining (`train.py`).
Chetak NEVER automatically trains on live user conversations.
"""

from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List

STORE_DIR = Path(__file__).resolve().parent / "feedback_store"
PENDING_FILE = STORE_DIR / "pending_feedback.jsonl"
APPROVED_FILE = STORE_DIR / "approved_examples.jsonl"


def _ensure_store() -> None:
    STORE_DIR.mkdir(parents=True, exist_ok=True)
    for f in (PENDING_FILE, APPROVED_FILE):
        if not f.exists():
            f.touch()


def record_consented_feedback(
    text: str,
    predicted_domain: str,
    predicted_task: str,
    corrected_domain: str | None,
    corrected_task: str | None,
    helpful: bool,
    consent: bool,
    notes: str = "",
) -> Dict[str, Any]:
    if not consent:
        raise ValueError("Explicit user consent is required to store feedback.")

    _ensure_store()
    record = {
        "feedback_id": f"fb_{uuid.uuid4().hex[:12]}",
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
        "text": text.strip()[:4000],
        "predicted_domain": predicted_domain,
        "predicted_task": predicted_task,
        "corrected_domain": corrected_domain.strip() if corrected_domain else None,
        "corrected_task": corrected_task.strip() if corrected_task else None,
        "helpful": bool(helpful),
        "consent": True,
        "approval_status": "pending_review",
        "notes": notes.strip()[:500],
    }
    with PENDING_FILE.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(record, ensure_ascii=False) + "\n")
    return record


def load_approved_examples() -> List[Dict[str, str]]:
    """Return human-approved training examples ready for offline retraining."""
    _ensure_store()
    approved: List[Dict[str, str]] = []
    with APPROVED_FILE.open("r", encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            try:
                row = json.loads(line)
                if row.get("text") and row.get("domain") and row.get("task_type"):
                    approved.append(row)
            except json.JSONDecodeError:
                continue
    return approved


def feedback_counts() -> Dict[str, int]:
    _ensure_store()
    def _count(path: Path) -> int:
        with path.open("r", encoding="utf-8") as fh:
            return sum(1 for ln in fh if ln.strip())
    return {
        "pending_review": _count(PENDING_FILE),
        "approved_for_retraining": _count(APPROVED_FILE),
    }
