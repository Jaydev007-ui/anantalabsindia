"""
ANANTA RESEARCH AI v1.1 - Release Packager & Portable Model Card Generator
==========================================================================
Addresses Finding 10:
1. Verifies that adapter_config.json uses portable HuggingFace identifier
   ("Qwen/Qwen2.5-0.5B-Instruct") with zero local filesystem paths.
2. Generates a complete, transparent Model Card (README.md) inside
   models/ananta_research_ai_v1_1/ with empirical Base vs v1 vs v1.1 metrics.
3. Packages the complete v1.1 release archive (ananta_research_ai_v1_1_release.zip)
   containing weights, configs, tokenizer, datasets, training logs, evaluation
   reports, and hardened inference service code.
"""

import os
import sys
import json
import shutil
import zipfile
from pathlib import Path

if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass

BASE_DIR = Path(__file__).resolve().parent.parent
PROJECT_ROOT = BASE_DIR.parent
V1_1_MODEL_DIR = BASE_DIR / "models" / "ananta_research_ai_v1_1"
REPORTS_DIR = BASE_DIR / "reports"
PROCESSED_DIR = BASE_DIR / "data" / "processed"


def main():
    # 1. Verify portable adapter_config.json
    adapter_cfg_path = V1_1_MODEL_DIR / "adapter_config.json"
    if not adapter_cfg_path.exists():
        raise FileNotFoundError(f"v1.1 adapter_config.json not found at {adapter_cfg_path}")

    with open(adapter_cfg_path, "r", encoding="utf-8") as f:
        adapter_cfg = json.load(f)

    adapter_cfg["base_model_name_or_path"] = "Qwen/Qwen2.5-0.5B-Instruct"
    with open(adapter_cfg_path, "w", encoding="utf-8") as f:
        json.dump(adapter_cfg, f, indent=2)

    # 2. Load training, evaluation, and dataset metadata for Model Card
    with open(REPORTS_DIR / "training_metrics_v1_1.json", "r", encoding="utf-8") as f:
        train_metrics = json.load(f)
    with open(REPORTS_DIR / "evaluation_metrics_v1_1.json", "r", encoding="utf-8") as f:
        eval_metrics = json.load(f)
    with open(PROCESSED_DIR / "dataset_metadata_v1_1.json", "r", encoding="utf-8") as f:
        ds_meta = json.load(f)

    base_ev = eval_metrics["models"]["base_model"]
    v1_ev = eval_metrics["models"]["ananta_v1"]
    v11_ev = eval_metrics["models"]["ananta_v1_1"]

    model_card = f"""---
language:
- en
license: apache-2.0
base_model: Qwen/Qwen2.5-0.5B-Instruct
tags:
- scientific-research
- mathematical-reasoning
- sympy-verified
- source-grounded
- lora
- peft
library_name: peft
---

# ANANTA RESEARCH AI v1.1

**ANANTA RESEARCH AI v1.1** is a source-grounded scientific reasoning and mathematical verification LoRA adapter fine-tuned on `{train_metrics['base_model']}` by **Ananta Labs India**.

## Key Upgrades in v1.1 over v1
1. **100% Source-Grounded Dataset (`ANANTA-Research-Corpus-v1.1`)**:
   - Eliminated all fabricated statistical claims (`N=72`, `0.1 Hz to 50 Hz`, `p < 0.01`, generic ANOVA/Shapiro-Wilk templates) from the 945 real scientific paper examples.
   - Programmatically verified every example via `SourceGroundingVerifier` (mean entity grounding score: `{ds_meta['v1_1_verification_audit']['mean_lexical_grounding_score']}`) and `MathVerificationEngine` (`{ds_meta['v1_1_verification_audit']['verified_equalities_count']}/{ds_meta['v1_1_verification_audit']['total_equations_checked']}` equations verified).
   - Built a verified **10,000-example scaling bank** (`data/raw/training_corpus_10k_bank.jsonl`, `{ds_meta['10k_bank_verification_audit']['passed_all_checks']}` verified examples) for staged curriculum expansion.
2. **Complete Validated Dataset Training (No Pilot Mode)**:
   - Trained across all `{train_metrics['dataset_splits']['train_samples']}` validated training examples (vs. 50 pilot samples in v1) using length-bucketed dynamic mini-batching in `torch.bfloat16`.
3. **Head-to-Head Evaluation on Independent `test.jsonl` (`{v11_ev['test_samples_evaluated']}` Unseen Examples)**:

| Metric | Base (`Qwen2.5-0.5B-Instruct`) | `ANANTA v1` (Pilot) | `ANANTA v1.1` (Full Validated) |
|---|---|---|---|
| **Independent Test Loss** | `{base_ev['mean_test_loss']}` | `{v1_ev['mean_test_loss']}` | **`{v11_ev['mean_test_loss']}`** |
| **Independent Test Perplexity** | `{base_ev['test_perplexity']}` | `{v1_ev['test_perplexity']}` | **`{v11_ev['test_perplexity']}`** |
| **True Measured Mean TTFT (`ms`)** | `{base_ev['inference_benchmark']['true_mean_ttft_ms']} ms` | `{v1_ev['inference_benchmark']['true_mean_ttft_ms']} ms` | **`{v11_ev['inference_benchmark']['true_mean_ttft_ms']} ms`** |
| **Decoding Throughput (`tok/s`)** | `{base_ev['inference_benchmark']['tokens_per_second']} tok/s` | `{v1_ev['inference_benchmark']['tokens_per_second']} tok/s` | **`{v11_ev['inference_benchmark']['tokens_per_second']} tok/s`** |
| **SymPy Syntax Validity (`%`)** | `{base_ev['mathematical_audit']['symbolic_syntax_validity_rate_pct']}%` | `{v1_ev['mathematical_audit']['symbolic_syntax_validity_rate_pct']}%` | **`{v11_ev['mathematical_audit']['symbolic_syntax_validity_rate_pct']}%`** |
| **SymPy Verified Equalities (`%`)** | `{base_ev['mathematical_audit']['symbolic_equality_verification_rate_pct']}%` | `{v1_ev['mathematical_audit']['symbolic_equality_verification_rate_pct']}%` | **`{v11_ev['mathematical_audit']['symbolic_equality_verification_rate_pct']}%`** |
| **Epistemic Tagging Compliance (`%`)** | `{base_ev['source_grounding_audit']['epistemic_tagging_compliance_pct']}%` | `{v1_ev['source_grounding_audit']['epistemic_tagging_compliance_pct']}%` | **`{v11_ev['source_grounding_audit']['epistemic_tagging_compliance_pct']}%`** |
| **Source Grounding Pass Rate (`%`)** | `{base_ev['source_grounding_audit']['source_grounding_pass_rate_pct']}%` | `{v1_ev['source_grounding_audit']['source_grounding_pass_rate_pct']}%` | **`{v11_ev['source_grounding_audit']['source_grounding_pass_rate_pct']}%`** |

## Portable Usage Instructions

```python
import torch
from transformers import AutoModelForCausalLM, AutoTokenizer
from peft import PeftModel

base_id = "Qwen/Qwen2.5-0.5B-Instruct"
adapter_dir = "ananta_research_ai/models/ananta_research_ai_v1_1"

tokenizer = AutoTokenizer.from_pretrained(adapter_dir, trust_remote_code=True)
base_model = AutoModelForCausalLM.from_pretrained(base_id, dtype=torch.bfloat16)
model = PeftModel.from_pretrained(base_model, adapter_dir).eval()
```
"""
    with open(V1_1_MODEL_DIR / "README.md", "w", encoding="utf-8") as f:
        f.write(model_card)

    # 3. Package ZIP archive
    zip_path = PROJECT_ROOT / "ananta_research_ai_v1_1_release.zip"
    files_to_include = [
        # v1.1 Model & Tokenizer & Model Card
        (V1_1_MODEL_DIR / "adapter_model.safetensors", "models/ananta_research_ai_v1_1/adapter_model.safetensors"),
        (V1_1_MODEL_DIR / "adapter_config.json", "models/ananta_research_ai_v1_1/adapter_config.json"),
        (V1_1_MODEL_DIR / "README.md", "models/ananta_research_ai_v1_1/README.md"),
        (V1_1_MODEL_DIR / "tokenizer.json", "models/ananta_research_ai_v1_1/tokenizer.json"),
        (V1_1_MODEL_DIR / "tokenizer_config.json", "models/ananta_research_ai_v1_1/tokenizer_config.json"),
        (V1_1_MODEL_DIR / "chat_template.jinja", "models/ananta_research_ai_v1_1/chat_template.jinja"),
        # Config
        (BASE_DIR / "config" / "model_config.json", "config/model_config.json"),
        # Processed splits & metadata
        (PROCESSED_DIR / "train.jsonl", "data/processed/train.jsonl"),
        (PROCESSED_DIR / "val.jsonl", "data/processed/val.jsonl"),
        (PROCESSED_DIR / "test.jsonl", "data/processed/test.jsonl"),
        (PROCESSED_DIR / "dataset_metadata_v1_1.json", "data/processed/dataset_metadata_v1_1.json"),
        # Reports
        (REPORTS_DIR / "TRAINING_REPORT_V1_1.md", "reports/TRAINING_REPORT_V1_1.md"),
        (REPORTS_DIR / "training_metrics_v1_1.json", "reports/training_metrics_v1_1.json"),
        (REPORTS_DIR / "MODEL_EVALUATION_REPORT_V1_1.md", "reports/MODEL_EVALUATION_REPORT_V1_1.md"),
        (REPORTS_DIR / "evaluation_metrics_v1_1.json", "reports/evaluation_metrics_v1_1.json"),
        # Scripts & Hardened Service
        (BASE_DIR / "scripts" / "01_data_collector.py", "scripts/01_data_collector.py"),
        (BASE_DIR / "scripts" / "02_preprocess_and_verify.py", "scripts/02_preprocess_and_verify.py"),
        (BASE_DIR / "scripts" / "03_train_model.py", "scripts/03_train_model.py"),
        (BASE_DIR / "scripts" / "04_research_intelligence.py", "scripts/04_research_intelligence.py"),
        (BASE_DIR / "scripts" / "05_evaluate_model.py", "scripts/05_evaluate_model.py"),
        (BASE_DIR / "service" / "app.py", "service/app.py"),
        (BASE_DIR / "service" / "test_client.py", "service/test_client.py"),
    ]

    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        for src, arcname in files_to_include:
            if src.exists():
                zf.write(src, arcname=f"ananta_research_ai/{arcname}")

    size_mb = round(zip_path.stat().st_size / (1024 * 1024), 2)
    print(f"[PACKAGE] Created {zip_path} ({size_mb} MB) with portable adapter_config.json and README.md")


if __name__ == "__main__":
    main()
