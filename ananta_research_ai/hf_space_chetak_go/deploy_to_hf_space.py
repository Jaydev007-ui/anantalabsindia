"""
Upload the staged CHETAK v1.3 (7B) adapter & Space runtime files to Hugging Face Space.

Default target: JayZala007/chetakai (https://jayzala007-chetakai.hf.space)

Usage:
    $env:HF_TOKEN = "hf_..."
    python ananta_research_ai/hf_space_chetak_go/deploy_to_hf_space.py
"""

import argparse
import os
import sys
from pathlib import Path

from huggingface_hub import HfApi

SPACE_DIR = Path(__file__).resolve().parent
DEFAULT_REPO_ID = "JayZala007/chetakai"
UPLOAD_FILES = [
    "requirements.txt",
    "app.py",
    "adapter_config.json",
    "adapter_model.safetensors",
]


def main() -> None:
    parser = argparse.ArgumentParser(description="Deploy CHETAK v1.3 (7B) to Hugging Face Space.")
    parser.add_argument("--repo-id", default=DEFAULT_REPO_ID, help=f"HF Space repo ID (default: {DEFAULT_REPO_ID})")
    parser.add_argument("--token", default=None, help="HF Write token (or set HF_TOKEN env var).")
    parser.add_argument("--include-readme", action="store_true", help="Also upload README.md to the Space.")
    args = parser.parse_args()

    token = (args.token or os.environ.get("HF_TOKEN") or os.environ.get("HUGGINGFACE_HUB_TOKEN") or "").strip()
    if not token:
        print(
            "[ERROR] Missing Hugging Face Write token.\n"
            "Set $env:HF_TOKEN=\"hf_...\" (create one at https://huggingface.co/settings/tokens with Write permission)\n"
            "or pass --token hf_...",
            file=sys.stderr,
        )
        sys.exit(1)

    files = list(UPLOAD_FILES)
    if args.include_readme:
        files.insert(0, "README.md")

    for fname in files:
        fpath = SPACE_DIR / fname
        if not fpath.exists():
            print(f"[ERROR] Missing staged file: {fpath}", file=sys.stderr)
            sys.exit(1)

    api = HfApi(token=token)
    who = api.whoami()
    print(f"[AUTH] Logged in as: {who.get('name', 'unknown')}")
    print(f"[SPACE] Uploading {len(files)} file(s) to {args.repo_id} ...")

    for fname in files:
        fpath = SPACE_DIR / fname
        size_mb = fpath.stat().st_size / (1024 * 1024)
        print(f"  -> Uploading {fname} ({size_mb:.2f} MB) ...", flush=True)
        api.upload_file(
            path_or_fileobj=str(fpath),
            path_in_repo=fname,
            repo_id=args.repo_id,
            repo_type="space",
            commit_message=f"Deploy CHETAK v1.3 (7B) Space update: {fname}",
        )
        print(f"     [OK] {fname}", flush=True)

    slug = args.repo_id.lower().replace("/", "-")
    print("\n[DONE] Upload complete!")
    print(f"  Space page : https://huggingface.co/spaces/{args.repo_id}")
    print(f"  Live URL   : https://{slug}.hf.space")
    print("  Note: ZeroGPU Space will automatically rebuild and load Qwen2.5-7B-Instruct + v1.3 LoRA (7.78B).")


if __name__ == "__main__":
    main()
