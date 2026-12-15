#!/usr/bin/env python3
"""
CHETAK 1.2 Optimization — Full-Context (256-Token) Continued GPU Fine-Tuning + Real 200-Q Eval
==============================================================================================
Fixes the 68-token training truncation mismatch in 03_train_model.py by continuing LoRA
fine-tuning from `models/ananta_research_ai_v1_2` at full 256-token context (128 prompt +
128 answer tokens) on `data/processed/train_50k.jsonl` (strictly 0% overlap with
`data/benchmark/chetak_v1_2_benchmark_200.jsonl`), then runs the exact real 200-question
disjoint evaluation from `05_evaluate_model.py`.
"""

import argparse
import importlib.util
import json
import math
import sys
import time
from pathlib import Path
from typing import Any, Dict, List

if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass

import torch
import torch.nn.functional as F
from torch.utils.data import DataLoader, Dataset
from transformers import AutoModelForCausalLM, AutoTokenizer
from peft import PeftModel

BASE_DIR = Path(__file__).resolve().parent.parent
TRAIN_50K_PATH = BASE_DIR / "data" / "processed" / "train_50k.jsonl"
VAL_50K_PATH = BASE_DIR / "data" / "processed" / "val_50k.jsonl"
BENCHMARK_200_PATH = BASE_DIR / "data" / "benchmark" / "chetak_v1_2_benchmark_200.jsonl"
V1_2_MODEL_DIR = BASE_DIR / "models" / "ananta_research_ai_v1_2"
OPT_MODEL_DIR = BASE_DIR / "models" / "ananta_research_ai_v1_2_optimized"
REPORTS_DIR = BASE_DIR / "reports"
LOCAL_FD = BASE_DIR / "foundation_model"

# Load shared helpers from 04_research_intelligence.py and 05_evaluate_model.py
def _load_mod(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, str(path))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod

_ri = _load_mod("ri", BASE_DIR / "scripts" / "04_research_intelligence.py")
_ev = _load_mod("ev", BASE_DIR / "scripts" / "05_evaluate_model.py")

format_qwen_prompt = _ri.format_qwen_prompt
MathVerificationEngine = _ri.MathVerificationEngine
evaluate_model_on_200_benchmark = _ev.evaluate_model_on_200_benchmark


class FullContextDataset(Dataset):
    """Domain-balanced pre-tokenized dataset at full 128 prompt + 128 answer tokens (256 total)."""

    def __init__(self, jsonl_path: Path, tokenizer, max_prompt: int = 128, max_answer: int = 128, max_load: int = 16000):
        t0 = time.time()
        by_domain: Dict[str, List[Dict[str, Any]]] = {}
        with open(jsonl_path, "r", encoding="utf-8") as f:
            for line in f:
                if line.strip():
                    row = json.loads(line)
                    by_domain.setdefault(row.get("domain", "General"), []).append(row)

        raw_items: List[Dict[str, Any]] = []
        dom_keys = sorted(by_domain.keys())
        max_dom_len = max((len(v) for v in by_domain.values()), default=0)
        for i in range(max_dom_len):
            for dk in dom_keys:
                if i < len(by_domain[dk]):
                    raw_items.append(by_domain[dk][i])
                    if max_load and len(raw_items) >= max_load:
                        break
            if max_load and len(raw_items) >= max_load:
                break

        prompts = [format_qwen_prompt(r.get("instruction", ""), r.get("input", ""), None) for r in raw_items]
        answers = [f"{r.get('output', '').strip()}<|im_end|>" for r in raw_items]

        self.samples: List[Dict[str, Any]] = []
        chunk = 2000
        for s in range(0, len(raw_items), chunk):
            p_enc = tokenizer(prompts[s : s + chunk], add_special_tokens=False, truncation=True, max_length=max_prompt)["input_ids"]
            a_enc = tokenizer(answers[s : s + chunk], add_special_tokens=False, truncation=True, max_length=max_answer)["input_ids"]
            for p_ids, a_ids in zip(p_enc, a_enc):
                full_ids = p_ids + a_ids
                lbls = [-100] * len(p_ids) + a_ids
                self.samples.append({"input_ids": full_ids, "labels": lbls, "length": len(full_ids)})

        print(f"[TOKENIZER] Pre-tokenized {len(self.samples):,} full-context (128+128) examples in {time.time()-t0:.1f}s", flush=True)

    def __len__(self):
        return len(self.samples)

    def __getitem__(self, idx):
        return self.samples[idx]


def make_collate(pad_id: int):
    def _collate(batch):
        max_l = max(x["length"] for x in batch)
        b_ids, b_mask, b_lbls = [], [], []
        for x in batch:
            pad = max_l - x["length"]
            b_ids.append(x["input_ids"] + [pad_id] * pad)
            b_mask.append([1] * x["length"] + [0] * pad)
            b_lbls.append(x["labels"] + [-100] * pad)
        return {
            "input_ids": torch.tensor(b_ids, dtype=torch.long),
            "attention_mask": torch.tensor(b_mask, dtype=torch.long),
            "labels": torch.tensor(b_lbls, dtype=torch.long),
        }
    return _collate


def masked_ce_loss(backbone, lm_head, input_ids, attention_mask, labels):
    hidden = backbone(input_ids=input_ids, attention_mask=attention_mask).last_hidden_state
    shift_h = hidden[:, :-1, :].reshape(-1, hidden.size(-1))
    shift_l = labels[:, 1:].reshape(-1)
    mask = shift_l != -100
    logits = lm_head(shift_h[mask])
    return F.cross_entropy(logits, shift_l[mask])


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--max-samples", type=int, default=16000)
    parser.add_argument("--batch-size", type=int, default=4)
    parser.add_argument("--grad-accum", type=int, default=2)
    parser.add_argument("--lr", type=float, default=1.2e-4)
    parser.add_argument("--gen-samples", type=int, default=6)
    args = parser.parse_args()

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    dtype = torch.bfloat16 if (device.type == "cuda" and torch.cuda.is_bf16_supported()) else torch.float32
    print(f"[OPTIMIZE CHETAK 1.2] Device={device}, dtype={dtype}, samples={args.max_samples:,}, seq=128+128", flush=True)

    fd_src = str(LOCAL_FD) if (LOCAL_FD.exists() and (LOCAL_FD / "model.safetensors").exists()) else "Qwen/Qwen2.5-0.5B-Instruct"
    tokenizer = AutoTokenizer.from_pretrained(str(V1_2_MODEL_DIR))
    if tokenizer.pad_token_id is None:
        tokenizer.pad_token_id = tokenizer.eos_token_id

    train_ds = FullContextDataset(TRAIN_50K_PATH, tokenizer, max_prompt=128, max_answer=128, max_load=args.max_samples)
    collate_fn = make_collate(tokenizer.pad_token_id)
    loader = DataLoader(train_ds, batch_size=args.batch_size, shuffle=True, collate_fn=collate_fn)

    base_model = AutoModelForCausalLM.from_pretrained(fd_src, dtype=dtype).to(device)
    base_model.config.use_cache = False
    model = PeftModel.from_pretrained(base_model, str(V1_2_MODEL_DIR), is_trainable=True, autocast_adapter_dtype=False)
    model.to(device)
    model.train()

    backbone = model.base_model.model.model
    lm_head = model.base_model.model.lm_head

    trainable_params = [p for p in model.parameters() if p.requires_grad]
    optimizer = torch.optim.AdamW(trainable_params, lr=args.lr, weight_decay=0.01)

    total_opt_steps = max(1, math.ceil(len(loader) / args.grad_accum))
    warmup_steps = max(10, int(0.05 * total_opt_steps))

    def lr_lambda(step: int) -> float:
        if step < warmup_steps:
            return float(step + 1) / float(warmup_steps)
        progress = float(step - warmup_steps) / float(max(1, total_opt_steps - warmup_steps))
        return max(0.05, 0.5 * (1.0 + math.cos(math.pi * progress)))

    scheduler = torch.optim.lr_scheduler.LambdaLR(optimizer, lr_lambda)

    t0 = time.time()
    running_loss = 0.0
    window_loss = 0.0
    window_n = 0
    opt_step = 0
    optimizer.zero_grad(set_to_none=True)

    for b_idx, batch in enumerate(loader, start=1):
        input_ids = batch["input_ids"].to(device)
        attention_mask = batch["attention_mask"].to(device)
        labels = batch["labels"].to(device)

        loss = masked_ce_loss(backbone, lm_head, input_ids, attention_mask, labels)
        (loss / args.grad_accum).backward()

        lv = float(loss.item())
        running_loss += lv
        window_loss += lv
        window_n += 1

        if b_idx % args.grad_accum == 0 or b_idx == len(loader):
            torch.nn.utils.clip_grad_norm_(trainable_params, 1.0)
            optimizer.step()
            scheduler.step()
            optimizer.zero_grad(set_to_none=True)
            opt_step += 1

        if b_idx % 400 == 0 or b_idx == len(loader):
            elapsed = time.time() - t0
            ex_done = min(b_idx * args.batch_size, len(train_ds))
            vram_mb = torch.cuda.max_memory_allocated() / (1024 ** 2) if device.type == "cuda" else 0.0
            print(
                f"  Step {b_idx:4d}/{len(loader)} | Ex {ex_done:5d}/{len(train_ds)} | "
                f"WinLoss={window_loss/max(window_n,1):.4f} | CumLoss={running_loss/b_idx:.4f} | "
                f"LR={scheduler.get_last_lr()[0]:.2e} | VRAM={vram_mb:.0f}MB | {elapsed:.0f}s",
                flush=True,
            )
            window_loss = 0.0
            window_n = 0

    train_elapsed = round(time.time() - t0, 2)
    OPT_MODEL_DIR.mkdir(parents=True, exist_ok=True)
    model.save_pretrained(str(OPT_MODEL_DIR))
    tokenizer.save_pretrained(str(OPT_MODEL_DIR))

    # Keep portable base_model_name_or_path
    cfg_f = OPT_MODEL_DIR / "adapter_config.json"
    if cfg_f.exists():
        cfg = json.loads(cfg_f.read_text(encoding="utf-8"))
        cfg["base_model_name_or_path"] = "Qwen/Qwen2.5-0.5B-Instruct"
        cfg_f.write_text(json.dumps(cfg, indent=2), encoding="utf-8")

    print(f"[SAVED] Optimized adapter -> {OPT_MODEL_DIR} ({train_elapsed}s)", flush=True)

    # REAL EVALUATION ON ALL 200 STRICTLY DISJOINT BENCHMARK QUESTIONS
    benchmark_items = []
    with open(BENCHMARK_200_PATH, "r", encoding="utf-8") as f:
        for line in f:
            if line.strip():
                benchmark_items.append(json.loads(line))

    # Stratified 1-per-category generation indices (identical to 05_evaluate_model.py)
    seen_cats = {}
    gen_indices = []
    for i, item in enumerate(benchmark_items):
        cat = item.get("benchmark_category", "General")
        if cat not in seen_cats and len(gen_indices) < args.gen_samples:
            seen_cats[cat] = True
            gen_indices.append(i)

    model.config.use_cache = True
    math_engine = MathVerificationEngine()
    eval_res = evaluate_model_on_200_benchmark(
        "CHETAK 1.2 (Full-Context Optimized)",
        model,
        tokenizer,
        device,
        benchmark_items,
        gen_indices,
        math_engine,
        max_new_tokens=110,
    )

    out_payload = {
        "training_summary": {
            "samples_trained": len(train_ds),
            "context_window": "128 prompt + 128 answer (256 total)",
            "final_cumulative_loss": round(running_loss / max(len(loader), 1), 4),
            "duration_seconds": train_elapsed,
            "device": str(device),
        },
        "evaluation": eval_res,
    }
    out_json = REPORTS_DIR / "evaluation_metrics_v1_2_optimized.json"
    out_json.write_text(json.dumps(out_payload, indent=2), encoding="utf-8")

    print("=" * 76, flush=True)
    print(f"[REAL EVAL COMPLETE] CHETAK 1.2 Optimized -> {out_json}", flush=True)
    print(f"  Overall Token Accuracy : {eval_res['overall_token_accuracy_pct']}%", flush=True)
    print(f"  Overall Mean Loss / PPL: {eval_res['overall_mean_loss']} / {eval_res['overall_perplexity']}", flush=True)
    for k, v in eval_res["nine_benchmark_dimensions"].items():
        print(f"  {k:<32}: {v}%", flush=True)
    print("=" * 76, flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
