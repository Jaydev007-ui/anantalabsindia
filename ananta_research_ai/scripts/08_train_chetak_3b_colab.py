"""
CHETAK v1.2 (ANANTA RESEARCH AI) - Cloud GPU (Google Colab) 2B-3B Parameter Training Pipeline
=============================================================================================
Trains a 2B-3B+ parameter foundation model (default: Qwen/Qwen2.5-3B-Instruct, 3.09B base +
~60M LoRA = ~3.15B total parameters) across all 28 engineering, computing, scientific, and
research-intelligence domains (70,200 VERIFIED training examples, 3,900 val, 3,900 test).

Key Capabilities:
1. Model presets ("3b", "3b-coder", "2b", "3.8b", "1.5b") or any HuggingFace CausalLM ID.
2. Enforces >= 2,000,000,000 total parameter guard (unless --allow-small-smoke-test is passed).
3. Automatic Cloud GPU precision & quantization selection:
   - Ampere/Ada/Hopper (L4 22.5GB, A100 40GB/80GB): native bfloat16 Tensor Cores + TF32 + SDPA
   - Turing (Colab Free Tesla T4 15GB, SM 7.5): float16 compute + 4-bit NF4 double-quant QLoRA
   - Master LoRA weights kept in float32 under torch.amp.autocast (eliminates fp16 underflow)
4. Full-context domain-interleaved pre-tokenization (default max_length=512, never truncating
   answers at max_length//2 like legacy 4GB RTX 2050 runs).
5. Architecture-agnostic Masked LM-Head Cross-Entropy Loss (projects only active assistant tokens
   where labels != -100, cutting peak VRAM by >50% and maximizing Cloud GPU throughput).
6. Resumable checkpoints + optional automatic Google Drive sync (--drive-dir).
7. Preserves local 0.5B adapters by writing strictly to models/ananta_research_ai_v1_2_3b/.
"""

import os
import sys
import json
import time
import math
import shutil
import psutil
import argparse
import importlib.util
from pathlib import Path
from typing import List, Dict, Any, Optional

if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass

os.environ.setdefault("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True")
import torch
import torch.nn.functional as F
from torch.utils.data import Dataset, DataLoader

BASE_DIR = Path(__file__).resolve().parent.parent
SCRIPTS_DIR = BASE_DIR / "scripts"
TRAIN_ALL_ENG_PATH = BASE_DIR / "data" / "processed" / "train_all_eng.jsonl"
VAL_ALL_ENG_PATH = BASE_DIR / "data" / "processed" / "val_all_eng.jsonl"
DEFAULT_OUTPUT_DIR = BASE_DIR / "models" / "ananta_research_ai_v1_2_3b"
DEFAULT_CKPT_DIR = BASE_DIR / "models" / "checkpoints_v1_2_3b"
REPORTS_DIR = BASE_DIR / "reports"

MODEL_PRESETS: Dict[str, str] = {
    "3b": "Qwen/Qwen2.5-3B-Instruct",
    "3b-coder": "Qwen/Qwen2.5-Coder-3B-Instruct",
    "2b": "google/gemma-2-2b-it",
    "3.8b": "microsoft/Phi-3.5-mini-instruct",
    "1.5b": "Qwen/Qwen2.5-1.5B-Instruct",
}

DEFAULT_TARGET_CANDIDATES = [
    "q_proj", "k_proj", "v_proj", "o_proj",
    "gate_proj", "up_proj", "down_proj",
    "qkv_proj", "gate_up_proj",
]

_ri_spec = importlib.util.spec_from_file_location("ri", str(SCRIPTS_DIR / "04_research_intelligence.py"))
_ri = importlib.util.module_from_spec(_ri_spec)
_ri_spec.loader.exec_module(_ri)
format_qwen_prompt = _ri.format_qwen_prompt
MathVerificationEngine = _ri.MathVerificationEngine


class FullContextInterleavedDataset(Dataset):
    """
    Domain-interleaved pre-tokenized dataset preserving complete assistant engineering derivations
    up to max_length (default 512) without legacy half-length answer truncation.
    """

    def __init__(
        self,
        jsonl_path: Path,
        tokenizer,
        max_length: int = 512,
        max_load: Optional[int] = None,
    ):
        if not jsonl_path.exists():
            raise FileNotFoundError(f"Dataset file not found: {jsonl_path}")

        t0 = time.time()
        by_domain: Dict[str, List[Dict[str, Any]]] = {}
        loaded = 0
        with open(jsonl_path, "r", encoding="utf-8") as f:
            for line in f:
                if not line.strip():
                    continue
                row = json.loads(line)
                dom = row.get("domain", "General")
                by_domain.setdefault(dom, []).append(row)
                loaded += 1
                if max_load is not None and loaded >= max_load * 4 and len(by_domain) >= 10:
                    # Load extra buffer for balanced interleaving, then cap after interleaving
                    break

        raw_items: List[Dict[str, Any]] = []
        dom_keys = sorted(by_domain.keys())
        max_dom_len = max((len(v) for v in by_domain.values()), default=0)
        for i in range(max_dom_len):
            for dk in dom_keys:
                if i < len(by_domain[dk]):
                    raw_items.append(by_domain[dk][i])
                    if max_load is not None and len(raw_items) >= max_load:
                        break
            if max_load is not None and len(raw_items) >= max_load:
                break

        prompts = [format_qwen_prompt(r.get("instruction", ""), r.get("input", ""), None) for r in raw_items]
        answers = [f"{r.get('output', '').strip()}<|im_end|>" for r in raw_items]

        self.domain_count = len(dom_keys)
        self.samples: List[Dict[str, Any]] = []
        chunk_size = 2500
        min_prompt_budget = 64

        for c_start in range(0, len(raw_items), chunk_size):
            p_chunk = prompts[c_start : c_start + chunk_size]
            a_chunk = answers[c_start : c_start + chunk_size]

            p_enc = tokenizer(p_chunk, add_special_tokens=False, truncation=True, max_length=max_length)["input_ids"]
            a_enc = tokenizer(a_chunk, add_special_tokens=False, truncation=True, max_length=max_length - min_prompt_budget)["input_ids"]

            for p_ids, a_ids in zip(p_enc, a_enc):
                if len(p_ids) + len(a_ids) > max_length:
                    p_keep = max(min_prompt_budget, max_length - len(a_ids))
                    p_ids = p_ids[:p_keep]
                    a_keep = max_length - len(p_ids)
                    a_ids = a_ids[:a_keep]
                full_ids = p_ids + a_ids
                lbls = [-100] * len(p_ids) + a_ids
                if any(x != -100 for x in lbls):
                    self.samples.append({
                        "input_ids": full_ids,
                        "labels": lbls,
                        "length": len(full_ids),
                    })

        avg_len = sum(s["length"] for s in self.samples) / max(len(self.samples), 1)
        print(
            f"[TOKENIZER] Pre-tokenized {len(self.samples):,} examples across {self.domain_count} domains "
            f"(avg_len={avg_len:.1f}, max_len={max_length}) in {time.time() - t0:.2f}s",
            flush=True,
        )

    def __len__(self) -> int:
        return len(self.samples)

    def __getitem__(self, idx: int) -> Dict[str, Any]:
        return self.samples[idx]


def make_collate_fn(pad_token_id: int):
    def collate_fn(batch: List[Dict[str, Any]]) -> Dict[str, torch.Tensor]:
        max_len = max(item["length"] for item in batch)
        b_ids, b_mask, b_lbls = [], [], []
        for item in batch:
            ids = item["input_ids"]
            lbls = item["labels"]
            pad_len = max_len - len(ids)
            b_ids.append(ids + [pad_token_id] * pad_len)
            b_mask.append([1] * len(ids) + [0] * pad_len)
            b_lbls.append(lbls + [-100] * pad_len)
        return {
            "input_ids": torch.tensor(b_ids, dtype=torch.long),
            "attention_mask": torch.tensor(b_mask, dtype=torch.long),
            "labels": torch.tensor(b_lbls, dtype=torch.long),
        }
    return collate_fn


def extract_backbone_and_head(peft_model):
    """Architecture-agnostic extraction of transformer backbone and lm_head for Qwen2/Gemma2/Phi3."""
    causal_lm = peft_model.get_base_model()
    prefix = getattr(causal_lm, "base_model_prefix", "model")
    backbone = getattr(causal_lm, prefix, None)
    if backbone is None:
        backbone = getattr(causal_lm, "model", None) or getattr(causal_lm, "transformer", None)
    lm_head = causal_lm.get_output_embeddings()
    if backbone is None or lm_head is None:
        raise RuntimeError(f"Could not extract backbone/lm_head from {type(causal_lm).__name__}")
    return backbone, lm_head


def detect_target_modules(base_model, requested: Optional[List[str]] = None) -> List[str]:
    """Select only linear projection module names that actually exist in base_model."""
    candidates = requested if requested else DEFAULT_TARGET_CANDIDATES
    present = set()
    for name, module in base_model.named_modules():
        if isinstance(module, torch.nn.Linear) or "Linear4bit" in type(module).__name__ or "Linear8bit" in type(module).__name__:
            leaf = name.split(".")[-1]
            if leaf in candidates:
                present.add(leaf)
    chosen = [m for m in candidates if m in present]
    if not chosen:
        raise RuntimeError(f"None of target modules {candidates} were found in {type(base_model).__name__}.")
    return chosen


def compute_masked_lm_loss(
    backbone,
    lm_head,
    input_ids: torch.Tensor,
    attention_mask: torch.Tensor,
    labels: torch.Tensor,
) -> torch.Tensor:
    """Compute causal LM cross-entropy loss only on supervised assistant tokens (labels != -100)."""
    hidden_states = backbone(input_ids=input_ids, attention_mask=attention_mask, use_cache=False).last_hidden_state
    shift_hidden = hidden_states[:, :-1, :].reshape(-1, hidden_states.size(-1))
    shift_labels = labels[:, 1:].reshape(-1)
    active_mask = shift_labels != -100
    if not active_mask.any():
        return shift_hidden.sum() * 0.0
    active_logits = lm_head(shift_hidden[active_mask])
    return F.cross_entropy(active_logits.float(), shift_labels[active_mask])


def evaluate_val_loss(
    backbone,
    lm_head,
    model,
    val_dataset: FullContextInterleavedDataset,
    collate_fn,
    device: torch.device,
    batch_size: int,
    use_amp: bool,
    compute_dtype: torch.dtype,
) -> float:
    model.eval()
    loader = DataLoader(val_dataset, batch_size=batch_size, shuffle=False, collate_fn=collate_fn)
    total_loss = 0.0
    steps = 0
    with torch.inference_mode():
        for batch in loader:
            input_ids = batch["input_ids"].to(device, non_blocking=True)
            attention_mask = batch["attention_mask"].to(device, non_blocking=True)
            labels = batch["labels"].to(device, non_blocking=True)
            with torch.amp.autocast("cuda", dtype=compute_dtype, enabled=use_amp):
                loss = compute_masked_lm_loss(backbone, lm_head, input_ids, attention_mask, labels)
            lv = float(loss.item())
            if not math.isnan(lv) and not math.isinf(lv):
                total_loss += lv
                steps += 1
    model.train()
    return total_loss / max(steps, 1)


def ensure_all_eng_dataset_exists(train_path: Path, val_path: Path) -> None:
    if train_path.exists() and val_path.exists():
        return
    print("[DATASET] All-engineering splits missing; running 07_expand_all_engineering_fields.py...", flush=True)
    spec = importlib.util.spec_from_file_location("exp_eng", str(SCRIPTS_DIR / "07_expand_all_engineering_fields.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    mod.main()


def sync_to_drive(src_dir: Path, drive_subdir: Optional[Path]) -> None:
    if drive_subdir is None:
        return
    try:
        drive_subdir.mkdir(parents=True, exist_ok=True)
        shutil.copytree(src_dir, drive_subdir, dirs_exist_ok=True)
    except Exception as e:
        print(f"[WARN] Google Drive sync skipped for {src_dir}: {e}", flush=True)


def run_engineering_spot_checks(model, tokenizer, device: torch.device, use_amp: bool, compute_dtype: torch.dtype) -> List[Dict[str, Any]]:
    """Run live generation & SymPy equation verification across diverse engineering disciplines."""
    prompts = [
        (
            "Aerospace and aeronautical engineering",
            "Using the Tsiolkovsky rocket equation with I_sp = 320 s, g_0 = 9.80665 m/s^2, wet mass m_0 = 4000 kg, and dry mass m_f = 1000 kg, calculate delta-v (in m/s).",
            "Rocket stage: I_sp = 320 s, g_0 = 9.80665 m/s^2, m_0 = 4000 kg, m_f = 1000 kg.",
        ),
        (
            "Chemical engineering",
            "For an isothermal steady-state CSTR with rate constant k = 0.5 min^-1, space-time tau = 4 min, and feed C_A0 = 2 mol/L, calculate Da, conversion X, and exit concentration C_A.",
            "CSTR: k = 0.5 min^-1, tau = 4 min, C_A0 = 2 mol/L.",
        ),
        (
            "Nuclear engineering",
            "A reactor core has effective multiplication factor k_eff = 1.02. Compute core reactivity rho and reactivity in pcm.",
            "Reactor criticality: k_eff = 1.02.",
        ),
        (
            "Renewable energy and power systems engineering",
            "For a balanced three-phase AC feeder with V_L = 400 V, I_L = 50 A, and PF = 0.85, compute apparent power S (kVA) and active power P (kW).",
            "3-phase system: V_L = 400 V, I_L = 50 A, PF = 0.85, sqrt(3) = 1.7320508.",
        ),
    ]
    verifier = MathVerificationEngine()
    results = []
    model.eval()
    with torch.inference_mode():
        for domain, inst, inp in prompts:
            p_str = format_qwen_prompt(inst, inp, None)
            inputs = tokenizer(p_str, return_tensors="pt").to(device)
            with torch.amp.autocast("cuda", dtype=compute_dtype, enabled=use_amp):
                gen_ids = model.generate(
                    **inputs,
                    max_new_tokens=220,
                    do_sample=False,
                    pad_token_id=tokenizer.pad_token_id,
                    eos_token_id=tokenizer.eos_token_id,
                )
            gen_text = tokenizer.decode(gen_ids[0][inputs["input_ids"].shape[1]:], skip_special_tokens=True)
            audit = verifier.audit_text_mathematics(gen_text)
            results.append({
                "domain": domain,
                "equations_detected": audit["total_equations_detected"],
                "equations_verified": audit["mathematically_correct_count"],
                "response_preview": gen_text[:500],
            })
    model.train()
    return results


def ensure_portable_adapter_config(adapter_dir: Path, base_model_id: str) -> None:
    cfg_path = adapter_dir / "adapter_config.json"
    if cfg_path.exists():
        with open(cfg_path, "r", encoding="utf-8") as f:
            data = json.load(f)
        data["base_model_name_or_path"] = base_model_id
        with open(cfg_path, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2)


def main():
    parser = argparse.ArgumentParser(description="CHETAK v1.2 2B-3B Cloud GPU (Google Colab) Training Pipeline")
    parser.add_argument("--model-preset", choices=list(MODEL_PRESETS.keys()), default="3b", help="Foundation preset.")
    parser.add_argument("--base-model", type=str, default=None, help="Override HF model ID or local path.")
    parser.add_argument("--min-params", type=int, default=2_000_000_000, help="Minimum total params guard (default 2B).")
    parser.add_argument("--allow-small-smoke-test", action="store_true", help="Bypass 2B guard strictly for local smoke tests.")
    parser.add_argument("--quantization", choices=["auto", "4bit", "none"], default="auto", help="QLoRA quantization mode.")
    parser.add_argument("--lora-r", type=int, default=32, help="LoRA rank.")
    parser.add_argument("--lora-alpha", type=int, default=64, help="LoRA alpha.")
    parser.add_argument("--lora-dropout", type=float, default=0.05, help="LoRA dropout.")
    parser.add_argument("--batch-size", type=int, default=4, help="Micro-batch size per step.")
    parser.add_argument("--grad-accum", type=int, default=8, help="Gradient accumulation steps (eff batch = 32).")
    parser.add_argument("--lr", type=float, default=1.5e-4, help="Peak learning rate.")
    parser.add_argument("--max-length", type=int, default=512, help="Max token sequence length.")
    parser.add_argument("--epochs", type=float, default=1.0, help="Number of epochs over training split.")
    parser.add_argument("--max-steps", type=int, default=0, help="Optional cap on micro-batch steps (0 = full epochs).")
    parser.add_argument("--max-train-samples", type=int, default=None, help="Optional cap on train samples loaded.")
    parser.add_argument("--max-val-samples", type=int, default=400, help="Validation sample count.")
    parser.add_argument("--log-every", type=int, default=50, help="Telemetry log frequency (micro-batch steps).")
    parser.add_argument("--save-every", type=int, default=250, help="Checkpoint save frequency (micro-batch steps).")
    parser.add_argument("--train-file", type=Path, default=TRAIN_ALL_ENG_PATH)
    parser.add_argument("--val-file", type=Path, default=VAL_ALL_ENG_PATH)
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT_DIR)
    parser.add_argument("--checkpoint-dir", type=Path, default=DEFAULT_CKPT_DIR)
    parser.add_argument("--drive-dir", type=Path, default=None, help="Optional Google Drive sync directory.")
    parser.add_argument("--resume", action="store_true", help="Resume from checkpoint-dir if trainer_state.json exists.")
    parser.add_argument("--skip-spot-check", action="store_true", help="Skip post-training generation check.")
    args = parser.parse_args()

    model_id = args.base_model if args.base_model else MODEL_PRESETS[args.model_preset]
    has_cuda = torch.cuda.is_available()
    device = torch.device("cuda" if has_cuda else "cpu")

    vram_gb = 0.0
    sm_major = 0
    gpu_name = "CPU"
    if has_cuda:
        props = torch.cuda.get_device_properties(0)
        gpu_name = props.name
        sm_major = props.major
        vram_gb = props.total_memory / (1024 ** 3)
        if sm_major >= 8:
            compute_dtype = torch.bfloat16
            torch.backends.cuda.matmul.allow_tf32 = True
            torch.backends.cudnn.allow_tf32 = True
        else:
            # Turing (Tesla T4 SM 7.5): native fp16 Tensor Cores (never emulated bf16!)
            compute_dtype = torch.float16
        torch.backends.cudnn.benchmark = True
        use_amp = True
    else:
        compute_dtype = torch.float32
        use_amp = False

    # Decide 4-bit QLoRA vs native bf16/fp16 LoRA
    use_4bit = False
    if args.quantization == "4bit":
        use_4bit = True
    elif args.quantization == "auto" and has_cuda and vram_gb < 22.0:
        use_4bit = True

    if use_4bit and not has_cuda:
        print("[WARN] 4-bit QLoRA requires CUDA; switching quantization to 'none'.", flush=True)
        use_4bit = False

    bnb_config = None
    if use_4bit:
        try:
            from transformers import BitsAndBytesConfig
            import bitsandbytes  # noqa: F401
            bnb_config = BitsAndBytesConfig(
                load_in_4bit=True,
                bnb_4bit_quant_type="nf4",
                bnb_4bit_use_double_quant=True,
                bnb_4bit_compute_dtype=compute_dtype,
            )
        except Exception as e:
            print(f"[WARN] bitsandbytes unavailable ({e}); falling back to native {compute_dtype} LoRA.", flush=True)
            use_4bit = False

    vm = psutil.virtual_memory()
    print("=" * 80)
    print("CHETAK v1.2 - Cloud GPU 2B-3B All-Engineering Training Pipeline")
    print("=" * 80)
    print(f"[MODEL]    {model_id} (preset={args.model_preset}, min_params={args.min_params:,})")
    print(f"[HARDWARE] {device} ({gpu_name}, SM={sm_major}, VRAM={vram_gb:.1f} GB) | dtype={compute_dtype} | 4bit_qlora={use_4bit}")
    print(f"[RAM]      {vm.total/(1024**3):.1f} GB total / {vm.available/(1024**3):.1f} GB available", flush=True)

    from transformers import AutoModelForCausalLM, AutoTokenizer, get_cosine_schedule_with_warmup
    from peft import LoraConfig, get_peft_model, PeftModel, prepare_model_for_kbit_training

    ensure_all_eng_dataset_exists(args.train_file, args.val_file)

    tokenizer = AutoTokenizer.from_pretrained(model_id, trust_remote_code=True)
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token

    load_kwargs: Dict[str, Any] = {
        "trust_remote_code": True,
        "dtype": compute_dtype,
    }
    if has_cuda:
        load_kwargs["attn_implementation"] = "sdpa"
    if use_4bit and bnb_config is not None:
        load_kwargs["quantization_config"] = bnb_config
        load_kwargs["device_map"] = {"": 0}

    base_model = AutoModelForCausalLM.from_pretrained(model_id, **load_kwargs)
    if not use_4bit:
        base_model = base_model.to(device)
    base_model.config.use_cache = False

    use_grad_ckpt = use_4bit or (has_cuda and (vram_gb < 20.0 or (vram_gb < 28.0 and args.batch_size >= 6)))
    if use_4bit:
        base_model = prepare_model_for_kbit_training(base_model, use_gradient_checkpointing=True)
    elif use_grad_ckpt:
        base_model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})
        if hasattr(base_model, "enable_input_require_grads"):
            base_model.enable_input_require_grads()

    args.output_dir.mkdir(parents=True, exist_ok=True)
    args.checkpoint_dir.mkdir(parents=True, exist_ok=True)
    state_file = args.checkpoint_dir / "trainer_state.json"
    opt_state_file = args.checkpoint_dir / "optimizer_scheduler.pt"

    resumed_step = 0
    history: List[Dict[str, Any]] = []
    if args.resume and state_file.exists() and (args.output_dir / "adapter_config.json").exists():
        print(f"[RESUME] Loading LoRA adapter from {args.output_dir}...", flush=True)
        model = PeftModel.from_pretrained(
            base_model,
            str(args.output_dir),
            is_trainable=True,
            autocast_adapter_dtype=True,
        )
        with open(state_file, "r", encoding="utf-8") as f:
            saved_state = json.load(f)
        resumed_step = int(saved_state.get("last_completed_step", 0))
        history = list(saved_state.get("training_history", []))
        print(f"[RESUME] Resuming from completed micro-batch step {resumed_step:,}.", flush=True)
    else:
        target_modules = detect_target_modules(base_model)
        print(f"[LORA]     Target modules: {target_modules} | r={args.lora_r} alpha={args.lora_alpha}", flush=True)
        lora_cfg = LoraConfig(
            r=args.lora_r,
            lora_alpha=args.lora_alpha,
            lora_dropout=args.lora_dropout,
            bias="none",
            task_type="CAUSAL_LM",
            target_modules=target_modules,
        )
        model = get_peft_model(base_model, lora_cfg, autocast_adapter_dtype=True)

    # Parameter count calculation (note: 4-bit packed params still report logical count in get_nb_trainable_parameters)
    trainable_params, all_params = model.get_nb_trainable_parameters()
    if use_4bit:
        # In bitsandbytes 4-bit, Linear4bit numel is packed uint8 (2 params/byte); compute exact logical count via config if underreported
        logical_base = sum(
            (p.numel() * 2 if p.dtype == torch.uint8 else p.numel())
            for p in base_model.parameters()
        )
        all_params = max(all_params, logical_base + trainable_params)

    print(
        f"[PARAMS]   Total: {all_params:,} ({all_params/1e9:.3f}B) | "
        f"Trainable LoRA: {trainable_params:,} ({trainable_params/max(all_params,1)*100:.3f}%)",
        flush=True,
    )
    if all_params < args.min_params and not args.allow_small_smoke_test:
        raise RuntimeError(
            f"Parameter count guard failed: model '{model_id}' has {all_params:,} params "
            f"(< required minimum {args.min_params:,}). Choose preset '3b' / '2b' / '3.8b', "
            f"or pass --allow-small-smoke-test strictly for local smoke verification."
        )

    backbone, lm_head = extract_backbone_and_head(model)

    train_dataset = FullContextInterleavedDataset(
        args.train_file, tokenizer, max_length=args.max_length, max_load=args.max_train_samples
    )
    val_dataset = FullContextInterleavedDataset(
        args.val_file, tokenizer, max_length=args.max_length, max_load=args.max_val_samples
    )
    collate_fn = make_collate_fn(tokenizer.pad_token_id)

    n_train = len(train_dataset)
    batches_per_epoch = math.ceil(n_train / args.batch_size)
    total_epoch_batches = max(1, int(math.ceil(batches_per_epoch * args.epochs)))
    target_steps = min(total_epoch_batches, args.max_steps) if args.max_steps > 0 else total_epoch_batches

    print(
        f"[PLAN]     Train={n_train:,} examples ({train_dataset.domain_count} domains) | "
        f"micro_batch={args.batch_size} x grad_accum={args.grad_accum} (eff={args.batch_size * args.grad_accum}) | "
        f"steps={resumed_step:,} -> {target_steps:,} ({args.epochs} epoch(s))",
        flush=True,
    )

    init_val_loss = evaluate_val_loss(
        backbone, lm_head, model, val_dataset, collate_fn, device,
        batch_size=args.batch_size, use_amp=use_amp, compute_dtype=compute_dtype,
    )
    init_val_ppl = round(math.exp(min(init_val_loss, 20.0)), 2)
    print(f"[VAL-INIT] Pre-Training Val Loss: {init_val_loss:.4f} (PPL: {init_val_ppl})", flush=True)

    trainable_list = [p for p in model.parameters() if p.requires_grad]
    optimizer = torch.optim.AdamW(trainable_list, lr=args.lr, weight_decay=0.01)
    total_opt_steps = max(math.ceil(target_steps / args.grad_accum), 1)
    warmup_steps = max(int(total_opt_steps * 0.04), 1)
    scheduler = get_cosine_schedule_with_warmup(
        optimizer, num_warmup_steps=warmup_steps, num_training_steps=total_opt_steps
    )
    # LoRA master weights stay float32 under autocast_adapter_dtype=True; enable GradScaler only if any trainable weight is fp16
    use_scaler = has_cuda and compute_dtype == torch.float16 and any(p.dtype == torch.float16 for p in trainable_list)
    scaler = torch.amp.GradScaler("cuda", enabled=use_scaler)

    if args.resume and resumed_step > 0 and opt_state_file.exists():
        ckpt = torch.load(opt_state_file, map_location=device)
        optimizer.load_state_dict(ckpt["optimizer"])
        scheduler.load_state_dict(ckpt["scheduler"])
        print(f"[RESUME] Restored optimizer & scheduler state at step {resumed_step:,}.", flush=True)

    if has_cuda:
        torch.cuda.empty_cache()
        torch.cuda.reset_peak_memory_stats()

    model.train()
    optimizer.zero_grad(set_to_none=True)
    t_start = time.time()
    running_loss = 0.0
    window_loss = 0.0
    window_steps = 0
    steps_run = 0
    nan_steps = 0
    last_grad_norm = 0.0

    for b_idx in range(resumed_step, target_steps):
        ep_idx = (b_idx * args.batch_size) % n_train
        batch_indices = [(ep_idx + k) % n_train for k in range(args.batch_size)]
        batch = collate_fn([train_dataset[i] for i in batch_indices])

        input_ids = batch["input_ids"].to(device, non_blocking=True)
        attention_mask = batch["attention_mask"].to(device, non_blocking=True)
        labels = batch["labels"].to(device, non_blocking=True)

        with torch.amp.autocast("cuda", dtype=compute_dtype, enabled=use_amp):
            raw_loss_tensor = compute_masked_lm_loss(backbone, lm_head, input_ids, attention_mask, labels)
            loss = raw_loss_tensor / args.grad_accum

        raw_loss = float(raw_loss_tensor.item())
        if math.isnan(raw_loss) or math.isinf(raw_loss):
            nan_steps += 1
            print(f"[WARN] NaN/Inf loss at step {b_idx+1}; skipping backward.", flush=True)
            optimizer.zero_grad(set_to_none=True)
            continue

        scaler.scale(loss).backward()
        running_loss += raw_loss
        window_loss += raw_loss
        window_steps += 1
        steps_run += 1

        if (b_idx + 1) % args.grad_accum == 0 or (b_idx + 1) == target_steps:
            scaler.unscale_(optimizer)
            grad_norm_t = torch.nn.utils.clip_grad_norm_(trainable_list, 1.0)
            gv = float(grad_norm_t.item())
            last_grad_norm = gv if (not math.isnan(gv) and not math.isinf(gv)) else 0.0
            scaler.step(optimizer)
            scaler.update()
            scheduler.step()
            optimizer.zero_grad(set_to_none=True)

        if steps_run % args.log_every == 0 or steps_run == 1 or (b_idx + 1) == target_steps:
            avg_l = running_loss / max(steps_run, 1)
            win_l = window_loss / max(window_steps, 1)
            window_loss = 0.0
            window_steps = 0
            ppl = math.exp(min(win_l, 20.0))
            lr_now = scheduler.get_last_lr()[0]
            elapsed = time.time() - t_start
            ex_done = (b_idx + 1) * args.batch_size
            ex_per_sec = (steps_run * args.batch_size) / max(elapsed, 1e-3)
            rem_ex = max(0, (target_steps - (b_idx + 1)) * args.batch_size)
            eta_min = (rem_ex / max(ex_per_sec, 1e-3)) / 60.0
            gpu_mb = round(torch.cuda.max_memory_allocated() / (1024 ** 2), 1) if has_cuda else 0.0
            rss_mb = round(psutil.Process(os.getpid()).memory_info().rss / (1024 ** 2), 1)

            print(
                f"Step [{b_idx+1:,}/{target_steps:,}] ({ex_done:,} ex | {ex_per_sec:.1f} ex/s | ETA {eta_min:.1f}m) | "
                f"WinLoss: {win_l:.4f} (Avg: {avg_l:.4f}, PPL: {ppl:.2f}) | "
                f"Grad: {last_grad_norm:.3f} | LR: {lr_now:.6f} | VRAM: {gpu_mb}MB | {elapsed:.1f}s",
                flush=True,
            )
            history.append({
                "step": b_idx + 1,
                "examples_processed": ex_done,
                "window_loss": round(win_l, 4),
                "running_loss": round(avg_l, 4),
                "perplexity": round(ppl, 2),
                "grad_norm": round(last_grad_norm, 4),
                "lr": round(lr_now, 7),
                "examples_per_sec": round(ex_per_sec, 2),
                "gpu_vram_mb": gpu_mb,
                "ram_rss_mb": rss_mb,
                "elapsed_sec": round(elapsed, 1),
            })

        if (b_idx + 1) % args.save_every == 0 or (b_idx + 1) == target_steps:
            model.save_pretrained(args.output_dir)
            tokenizer.save_pretrained(args.output_dir)
            ensure_portable_adapter_config(args.output_dir, model_id)
            torch.save({"optimizer": optimizer.state_dict(), "scheduler": scheduler.state_dict()}, opt_state_file)
            with open(state_file, "w", encoding="utf-8") as f:
                json.dump({
                    "model_id": model_id,
                    "last_completed_step": b_idx + 1,
                    "target_steps": target_steps,
                    "total_parameters": all_params,
                    "trainable_parameters": trainable_params,
                    "nan_steps": nan_steps,
                    "training_history": history,
                }, f, indent=2)
            if args.drive_dir is not None:
                sync_to_drive(args.output_dir, args.drive_dir / "adapter")
                sync_to_drive(args.checkpoint_dir, args.drive_dir / "checkpoints")

    total_duration = time.time() - t_start
    final_val_loss = evaluate_val_loss(
        backbone, lm_head, model, val_dataset, collate_fn, device,
        batch_size=args.batch_size, use_amp=use_amp, compute_dtype=compute_dtype,
    )
    final_val_ppl = round(math.exp(min(final_val_loss, 20.0)), 2)
    final_train_loss = round(running_loss / max(steps_run, 1), 4)
    peak_vram_mb = round(torch.cuda.max_memory_allocated() / (1024 ** 2), 1) if has_cuda else 0.0

    spot_checks = []
    if not args.skip_spot_check:
        print("[VERIFY] Running multi-engineering SymPy generation spot checks...", flush=True)
        spot_checks = run_engineering_spot_checks(model, tokenizer, device, use_amp, compute_dtype)

    summary = {
        "model_name": "CHETAK v1.2 (All-Engineering 2B-3B Cloud GPU)",
        "foundation_model": model_id,
        "total_parameters": all_params,
        "total_parameters_billions": round(all_params / 1e9, 3),
        "trainable_lora_parameters": trainable_params,
        "quantization": "4bit-nf4-qlora" if use_4bit else f"native-{compute_dtype}",
        "device": f"{device} ({gpu_name})",
        "vram_gb": round(vram_gb, 2),
        "domains_trained": train_dataset.domain_count,
        "train_examples_loaded": n_train,
        "steps_completed": target_steps,
        "nan_steps": nan_steps,
        "initial_val_loss": round(init_val_loss, 4),
        "initial_val_ppl": init_val_ppl,
        "final_train_loss": final_train_loss,
        "final_val_loss": round(final_val_loss, 4),
        "final_val_ppl": final_val_ppl,
        "peak_vram_mb": peak_vram_mb,
        "duration_min": round(total_duration / 60.0, 2),
        "output_adapter_dir": str(args.output_dir),
        "spot_checks": spot_checks,
        "history": history,
    }

    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    metrics_path = REPORTS_DIR / "training_metrics_v1_2_3b.json"
    with open(metrics_path, "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)

    report_md = f"""# CHETAK v1.2 — 2B–3B All-Engineering Cloud GPU Training Report

- **Foundation Model:** `{model_id}` (`{all_params:,}` total / `{all_params/1e9:.3f}B`, `{trainable_params:,}` trainable LoRA)
- **GPU & Precision:** `{device} ({gpu_name})`, `{summary['quantization']}`, Peak VRAM `{peak_vram_mb} MB`
- **Domains Covered:** `{train_dataset.domain_count}` (all 19 engineering & computing fields + sciences + research)
- **Training Loss:** `{final_train_loss}` | **Val Loss:** `{init_val_loss:.4f} -> {final_val_loss:.4f}` (PPL `{init_val_ppl} -> {final_val_ppl}`)
- **NaN/Inf Steps:** `{nan_steps}` | **Duration:** `{summary['duration_min']} min`
- **Adapter Saved To:** `{args.output_dir}`
"""
    with open(REPORTS_DIR / "TRAINING_REPORT_V1_2_3B_COLAB.md", "w", encoding="utf-8") as f:
        f.write(report_md)

    print(
        f"\n[COMPLETE] {model_id} ({all_params/1e9:.3f}B) | Val {init_val_loss:.4f} -> {final_val_loss:.4f} "
        f"| Peak VRAM: {peak_vram_mb} MB | NaN steps: {nan_steps} | Adapter: {args.output_dir}",
        flush=True,
    )


if __name__ == "__main__":
    main()
