"""
CHETAK v1.2 (ANANTA RESEARCH AI) - Self-Contained Google Colab Notebook & Bundle Generator
==========================================================================================
Generates:
  1. ananta_research_ai/colab/Chetak_v1_2_3B_Colab_Cloud_GPU_Training.ipynb
     (Fully self-contained: embeds compressed scripts so uploading ONLY the .ipynb to
      Google Colab works with zero manual file uploads.)
  2. ananta_research_ai/colab/chetak_v1_2_colab_scripts_bundle.zip
     (Lightweight archive of scripts + config for alternative upload / Drive storage.)
  3. ananta_research_ai/colab/COLAB_CLOUD_GPU_GUIDE.md
"""

import os
import sys
import json
import zlib
import base64
import zipfile
from pathlib import Path
from typing import List, Dict, Any

if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass

BASE_DIR = Path(__file__).resolve().parent.parent
SCRIPTS_DIR = BASE_DIR / "scripts"
CONFIG_DIR = BASE_DIR / "config"
COLAB_DIR = BASE_DIR / "colab"
COLAB_DIR.mkdir(parents=True, exist_ok=True)

EMBEDDED_FILES = [
    ("config/model_config.json", CONFIG_DIR / "model_config.json"),
    ("scripts/01_data_collector.py", SCRIPTS_DIR / "01_data_collector.py"),
    ("scripts/02_preprocess_and_verify.py", SCRIPTS_DIR / "02_preprocess_and_verify.py"),
    ("scripts/04_research_intelligence.py", SCRIPTS_DIR / "04_research_intelligence.py"),
    ("scripts/07_expand_all_engineering_fields.py", SCRIPTS_DIR / "07_expand_all_engineering_fields.py"),
    ("scripts/08_train_chetak_3b_colab.py", SCRIPTS_DIR / "08_train_chetak_3b_colab.py"),
]


def md_cell(lines: List[str]) -> Dict[str, Any]:
    return {
        "cell_type": "markdown",
        "metadata": {},
        "source": [line + "\n" for line in lines],
    }


def code_cell(lines: List[str]) -> Dict[str, Any]:
    return {
        "cell_type": "code",
        "execution_count": None,
        "metadata": {},
        "outputs": [],
        "source": [line + "\n" for line in lines],
    }


def build_compact_papers_seed_jsonl() -> str:
    """Extract one JSONL record per unique cached paper (189 papers) for offline Colab builds."""
    backup_dir = BASE_DIR / "data" / "v1_backup"
    seen_titles = set()
    kept_lines: List[str] = []
    for fname in ("train.jsonl", "val.jsonl"):
        fpath = backup_dir / fname
        if not fpath.exists():
            continue
        with open(fpath, "r", encoding="utf-8") as f:
            for line in f:
                if not line.strip():
                    continue
                row = json.loads(line)
                inp = row.get("input", "")
                if inp.startswith("Paper Title:") and "\nAbstract Context:" in inp:
                    title = inp.split("\nAbstract Context:", 1)[0].replace("Paper Title:", "").strip()
                    if title and title not in seen_titles:
                        seen_titles.add(title)
                        kept_lines.append(json.dumps({
                            "input": inp,
                            "domain": row.get("domain", "Physics and applied sciences"),
                            "metadata": {"source": row.get("metadata", {}).get("source", "arXiv/OpenAlex")},
                        }, ensure_ascii=False))
    if not kept_lines:
        raise RuntimeError(f"No cached scientific papers found under {backup_dir}")
    return "\n".join(kept_lines) + "\n"


def build_embedded_payload() -> str:
    payload: Dict[str, str] = {}
    for rel_path, abs_path in EMBEDDED_FILES:
        if not abs_path.exists():
            raise FileNotFoundError(f"Missing required file for Colab bundle: {abs_path}")
        payload[rel_path] = abs_path.read_text(encoding="utf-8")
    payload["data/v1_backup/train.jsonl"] = build_compact_papers_seed_jsonl()
    raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    comp = zlib.compress(raw, level=9)
    return base64.b64encode(comp).decode("ascii")


def build_notebook(b64_payload: str) -> Dict[str, Any]:
    # Chunk base64 string into neat lines for readable JSON diffs
    chunk_size = 100
    chunks = [b64_payload[i : i + chunk_size] for i in range(0, len(b64_payload), chunk_size)]

    bootstrap_lines = [
        "# @title 2. Mount Google Drive (optional) & Extract Self-Contained Chetak v1.2 Pipeline",
        "import base64, json, os, zlib",
        "from pathlib import Path",
        "",
        "MOUNT_GOOGLE_DRIVE = False  # @param {type:'boolean'}",
        "DRIVE_PROJECT_DIR = '/content/drive/MyDrive/Chetak_v1_2_3B_Colab'  # @param {type:'string'}",
        "WORKSPACE_DIR = Path('/content/ananta_research_ai')",
        "",
        "drive_dir_arg = None",
        "if MOUNT_GOOGLE_DRIVE:",
        "    try:",
        "        from google.colab import drive",
        "        drive.mount('/content/drive', force_remount=False)",
        "        Path(DRIVE_PROJECT_DIR).mkdir(parents=True, exist_ok=True)",
        "        drive_dir_arg = DRIVE_PROJECT_DIR",
        "        print('[DRIVE] Syncing checkpoints to:', DRIVE_PROJECT_DIR)",
        "    except Exception as exc:",
        "        print('[DRIVE] Skipping Google Drive mount:', exc)",
        "",
        "EMBEDDED_B64 = (",
    ]
    for ch in chunks:
        bootstrap_lines.append(f"    '{ch}'")
    bootstrap_lines.extend([
        ")",
        "",
        "bundle_data = json.loads(zlib.decompress(base64.b64decode(EMBEDDED_B64)).decode('utf-8'))",
        "for rel_path, content in bundle_data.items():",
        "    out_file = WORKSPACE_DIR / rel_path",
        "    out_file.parent.mkdir(parents=True, exist_ok=True)",
        "    out_file.write_text(content, encoding='utf-8')",
        "print(f'[BOOTSTRAP] Materialized {len(bundle_data)} pipeline files into {WORKSPACE_DIR}')",
        "for rel_path in sorted(bundle_data.keys()):",
        "    print('  -', rel_path)",
    ])

    cells = [
        md_cell([
            "# CHETAK v1.2 (Ananta Research AI) — 2B–3B Parameter Cloud GPU Training (All Engineering Fields)",
            "",
            "This **fully self-contained** Google Colab notebook trains **Chetak v1.2 (3.15B total parameters: `Qwen/Qwen2.5-3B-Instruct` + LoRA `r=32, alpha=64`)** across **28 verified domains (78,000 examples)** covering **all 19 engineering & computing disciplines**:",
            "",
            "- Mechanical, Electrical & Electronics, Civil, Computer Science, AI & ML",
            "- Chemical, Aerospace & Aeronautical, Materials Science & Metallurgical, Biomedical, Environmental & Water Resources",
            "- Industrial & Systems, Nuclear, Robotics/Mechatronics/Control, Telecommunications & RF, Petroleum/Mining/Geological",
            "- Marine/Naval/Ocean, Automotive & Propulsion, Renewable Energy & Power Systems, Agricultural & Biosystems",
            "- Plus Physics, Mathematics, Chemistry, Biology, and 5 Scientific Research Intelligence domains.",
            "",
            "**Runtime setup:** `Runtime -> Change runtime type -> Hardware accelerator: GPU (T4 / L4 / A100)`",
            "",
            "- **Tesla T4 (15 GB, Free Colab):** Automatically selects `4-bit NF4 QLoRA` + `float16` Tensor Cores (~6 GB VRAM).",
            "- **L4 (22.5 GB) / A100 (40–80 GB, Colab Pro):** Automatically selects native `bfloat16` Tensor Cores + TF32 + SDPA.",
        ]),
        code_cell([
            "# @title 1. Check Cloud GPU & Install Dependencies",
            "!nvidia-smi",
            "import torch",
            "print('PyTorch:', torch.__version__, '| CUDA available:', torch.cuda.is_available())",
            "if torch.cuda.is_available():",
            "    props = torch.cuda.get_device_properties(0)",
            "    print(f'GPU: {props.name} | SM {props.major}.{props.minor} | VRAM: {props.total_memory / (1024**3):.2f} GB')",
            "else:",
            "    print('WARNING: No GPU detected! Switch Runtime -> Change runtime type -> GPU.')",
            "!pip install -q -U transformers peft bitsandbytes accelerate sympy psutil",
        ]),
        code_cell(bootstrap_lines),
        code_cell([
            "# @title 3. Build & 9-Stage Verify All-Engineering Dataset (28 Domains / 78,000 VERIFIED + 340 Benchmark)",
            "import os, json",
            "os.chdir('/content/ananta_research_ai')",
            "!python scripts/07_expand_all_engineering_fields.py",
            "meta = json.load(open('data/processed/dataset_metadata_v1_2_all_eng.json'))",
            "print('\\nTotal Domains:', meta['total_domains'])",
            "print('Total VERIFIED Examples:', f\"{meta['total_verified_examples']:,}\")",
            "print('Splits:', meta['splits'])",
            "print('Benchmark Questions:', meta['benchmark_questions_total'], '| Isolation:', meta['benchmark_isolation_verified'])",
            "print('New Engineering Math Accuracy:', meta['new_domain_math_verification']['accuracy_pct'], '%')",
        ]),
        code_cell([
            "# @title 4. Train Chetak v1.2 (2B-3B Parameters) on Cloud GPU",
            "MODEL_PRESET = '3b'  # @param ['3b', '3b-coder', '2b', '3.8b', '1.5b']",
            "QUANTIZATION = 'auto'  # @param ['auto', '4bit', 'none']",
            "EPOCHS = 1.0  # @param {type:'number'}",
            "MAX_LENGTH = 512  # @param {type:'integer'}",
            "BATCH_SIZE = 4  # @param {type:'integer'}",
            "GRAD_ACCUM = 8  # @param {type:'integer'}",
            "LEARNING_RATE = 0.00015  # @param {type:'number'}",
            "LORA_R = 32  # @param {type:'integer'}",
            "LORA_ALPHA = 64  # @param {type:'integer'}",
            "MAX_STEPS = 0  # @param {type:'integer'}",
            "RESUME = True  # @param {type:'boolean'}",
            "",
            "import os, subprocess, sys",
            "os.chdir('/content/ananta_research_ai')",
            "os.environ['PYTORCH_CUDA_ALLOC_CONF'] = 'expandable_segments:True'",
            "cmd = [",
            "    sys.executable, '-u', 'scripts/08_train_chetak_3b_colab.py',",
            "    '--model-preset', MODEL_PRESET,",
            "    '--quantization', QUANTIZATION,",
            "    '--epochs', str(EPOCHS),",
            "    '--max-length', str(MAX_LENGTH),",
            "    '--batch-size', str(BATCH_SIZE),",
            "    '--grad-accum', str(GRAD_ACCUM),",
            "    '--lr', str(LEARNING_RATE),",
            "    '--lora-r', str(LORA_R),",
            "    '--lora-alpha', str(LORA_ALPHA),",
            "    '--max-steps', str(MAX_STEPS),",
            "]",
            "if RESUME:",
            "    cmd.append('--resume')",
            "if drive_dir_arg:",
            "    cmd.extend(['--drive-dir', drive_dir_arg])",
            "print('Launching:', ' '.join(cmd))",
            "proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)",
            "for line in proc.stdout:",
            "    print(line, end='', flush=True)",
            "ret = proc.wait()",
            "if ret != 0:",
            "    raise subprocess.CalledProcessError(ret, cmd)",
        ]),
        code_cell([
            "# @title 5. Inspect Training Report & Multi-Engineering SymPy Spot Checks",
            "import json",
            "from pathlib import Path",
            "metrics_file = Path('/content/ananta_research_ai/reports/training_metrics_v1_2_3b.json')",
            "if metrics_file.exists():",
            "    m = json.loads(metrics_file.read_text(encoding='utf-8'))",
            "    print(f\"Model: {m['foundation_model']} ({m['total_parameters_billions']}B total params)\")",
            "    print(f\"Trainable LoRA: {m['trainable_lora_parameters']:,} | Quantization: {m['quantization']}\")",
            "    print(f\"Val Loss: {m['initial_val_loss']} -> {m['final_val_loss']} | PPL: {m['initial_val_ppl']} -> {m['final_val_ppl']}\")",
            "    print(f\"Peak VRAM: {m['peak_vram_mb']} MB | NaN steps: {m['nan_steps']} | Duration: {m['duration_min']} min\")",
            "    print('\\n--- Engineering Spot Checks ---')",
            "    for sc in m.get('spot_checks', []):",
            "        print(f\"[{sc['domain']}] Verified {sc['equations_verified']}/{sc['equations_detected']} equations\")",
            "        print(sc['response_preview'][:320].replace('\\n', ' '), '\\n')",
            "else:",
            "    print('Run cell 4 first to generate training_metrics_v1_2_3b.json.')",
        ]),
        code_cell([
            "# @title 6. Package & Download Trained Chetak v1.2 3B Adapter (.zip)",
            "import shutil, zipfile",
            "from pathlib import Path",
            "workspace = Path('/content/ananta_research_ai')",
            "zip_path = Path('/content/chetak_v1_2_3b_all_engineering.zip')",
            "include_dirs = [",
            "    workspace / 'models' / 'ananta_research_ai_v1_2_3b',",
            "    workspace / 'reports',",
            "    workspace / 'data' / 'processed' / 'dataset_metadata_v1_2_all_eng.json',",
            "]",
            "with zipfile.ZipFile(zip_path, 'w', zipfile.ZIP_DEFLATED) as zf:",
            "    for target in include_dirs:",
            "        if target.is_file():",
            "            zf.write(target, target.relative_to(workspace))",
            "        elif target.is_dir():",
            "            for fp in target.rglob('*'):",
            "                if fp.is_file():",
            "                    zf.write(fp, fp.relative_to(workspace))",
            "print(f'Created archive: {zip_path} ({zip_path.stat().st_size / (1024**2):.2f} MB)')",
            "if drive_dir_arg:",
            "    dst = Path(drive_dir_arg) / zip_path.name",
            "    shutil.copy2(zip_path, dst)",
            "    print('Copied backup to Google Drive:', dst)",
            "try:",
            "    from google.colab import files",
            "    files.download(str(zip_path))",
            "except Exception as exc:",
            "    print('Direct browser download skipped (fetch from Google Drive):', exc)",
        ]),
    ]

    return {
        "nbformat": 4,
        "nbformat_minor": 5,
        "metadata": {
            "accelerator": "GPU",
            "colab": {
                "name": "Chetak_v1_2_3B_Colab_Cloud_GPU_Training.ipynb",
                "provenance": [],
                "gpuType": "T4",
            },
            "kernelspec": {
                "display_name": "Python 3",
                "language": "python",
                "name": "python3",
            },
            "language_info": {
                "name": "python",
                "version": "3.10.12",
            },
        },
        "cells": cells,
    }


def build_scripts_zip(out_zip: Path) -> None:
    with zipfile.ZipFile(out_zip, "w", zipfile.ZIP_DEFLATED) as zf:
        for rel_path, abs_path in EMBEDDED_FILES:
            zf.write(abs_path, f"ananta_research_ai/{rel_path}")


def write_guide(out_md: Path) -> None:
    content = """# CHETAK v1.2 — Google Colab Cloud GPU Guide (2B–3B Parameters, All Engineering Fields)

## Quick Start (Zero Extra Uploads Needed)
1. Open [Google Colab](https://colab.research.google.com).
2. Click **File -> Upload notebook** and select `Chetak_v1_2_3B_Colab_Cloud_GPU_Training.ipynb`.
3. Select **Runtime -> Change runtime type -> Hardware accelerator: GPU** (Free **T4**, or Pro **L4 / A100**).
4. Click **Runtime -> Run all**.

Everything required (all Python scripts, `04_research_intelligence.py`, dataset expansion, SymPy verification, and `08_train_chetak_3b_colab.py`) is **embedded directly inside Cell 2** of the notebook.

## Model Options (`MODEL_PRESET` in Cell 4)
| Preset | HuggingFace Model ID | Total Params | Recommended GPU |
|---|---|---:|---|
| `3b` *(default)* | `Qwen/Qwen2.5-3B-Instruct` | **~3.15B** | T4 (4-bit QLoRA) / L4 / A100 (bf16) |
| `3b-coder` | `Qwen/Qwen2.5-Coder-3B-Instruct` | **~3.15B** | T4 / L4 / A100 |
| `2b` | `google/gemma-2-2b-it` | **~2.65B** | T4 / L4 / A100 *(requires HF gated token)* |
| `3.8b` | `microsoft/Phi-3.5-mini-instruct` | **~3.88B** | T4 (4-bit QLoRA) / L4 / A100 |
| `1.5b` | `Qwen/Qwen2.5-1.5B-Instruct` | **~1.58B** | T4 (requires `--min-params` override) |

## All 28 Domains (78,000 VERIFIED Examples)
- **Existing 14 Domains (50,000):** Physics, Mathematics, Mechanical, Electrical & Electronics, Civil, AI/ML, Computer Science, Chemistry, Biology, Research Methodology, Literature Review, Research Gaps, Hypothesis Generation, Experimental Design.
- **New 14 Engineering Fields (+28,000):** Chemical, Aerospace & Aeronautical, Materials Science & Metallurgical, Biomedical, Environmental & Water Resources, Industrial & Systems, Nuclear, Robotics/Mechatronics/Control, Telecommunications & RF, Petroleum/Mining/Geological, Marine/Naval/Ocean, Automotive & Propulsion, Renewable Energy & Power Systems, Agricultural & Biosystems.

## Importing the Trained 3B Adapter Locally
1. Extract `chetak_v1_2_3b_all_engineering.zip` into `ananta_research_ai/`.
2. The adapter lands at `ananta_research_ai/models/ananta_research_ai_v1_2_3b/` (leaving local 0.5B adapters untouched).
3. Launch the inference service with:
   ```powershell
   $env:CHETAK_ENABLE_LORA="1"
   $env:CHETAK_MODEL_VARIANT="3b"
   $env:CHETAK_LOAD_IN_4BIT="1"  # recommended on 4GB VRAM GPUs
   python ananta_research_ai/service/app.py
   ```
"""
    out_md.write_text(content, encoding="utf-8")


def main():
    b64_payload = build_embedded_payload()
    nb = build_notebook(b64_payload)

    nb_path = COLAB_DIR / "Chetak_v1_2_3B_Colab_Cloud_GPU_Training.ipynb"
    zip_path = COLAB_DIR / "chetak_v1_2_colab_scripts_bundle.zip"
    guide_path = COLAB_DIR / "COLAB_CLOUD_GPU_GUIDE.md"

    nb_path.write_text(json.dumps(nb, indent=2), encoding="utf-8")
    build_scripts_zip(zip_path)
    write_guide(guide_path)

    print(f"[CREATED] {nb_path} ({nb_path.stat().st_size / 1024:.1f} KB)")
    print(f"[CREATED] {zip_path} ({zip_path.stat().st_size / 1024:.1f} KB)")
    print(f"[CREATED] {guide_path} ({guide_path.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
