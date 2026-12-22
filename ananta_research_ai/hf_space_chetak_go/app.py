"""
Chetak AI — CHETAK v1.3 (7B) on NVIDIA ZeroGPU (Hugging Face Spaces)
====================================================================
- Automatically detects and merges your uploaded Chetak LoRA adapter
  (`adapter_config.json` + `adapter_model.safetensors` in Space root or `./adapter/`,
  or via optional `CHETAK_ADAPTER_REPO` env var).
- Defaults to `Qwen/Qwen2.5-7B-Instruct` + v1.3 LoRA (r=64, alpha=128, ~7.78B total).
- Uses `low_cpu_mem_usage=True` and frees merge tensors immediately to keep RAM low.
- Runs inference on Free NVIDIA ZeroGPU (`@spaces.GPU`) with automatic CPU fallback.
- Exposes native Gradio 6 API endpoints:
    /gradio_api/call/health        -> JSON status string
    /gradio_api/call/chat          -> streaming SSE response (Chetak GO)
    /gradio_api/call/hybrid_draft  -> concise Stage-1 draft + SymPy equation audit
                                      for Chetak 1.2 (7B + NVIDIA NIM fusion)
"""

import gc
import json
import os
import re
import threading
import time
import traceback
from pathlib import Path
from typing import Any, Dict, Generator, List, Optional

# ZeroGPU requires `import spaces` BEFORE importing torch / transformers / gradio.
try:
    import spaces
except ImportError:
    spaces = None

import gradio as gr
import torch
from huggingface_hub import snapshot_download
from safetensors.torch import load_file as load_safetensors_file
from transformers import AutoModelForCausalLM, AutoTokenizer, TextIteratorStreamer

BASE_DIR = Path(__file__).resolve().parent
API_KEY_REQUIRED = os.environ.get("ANANTA_API_KEY", "").strip()
CHETAK_ADAPTER_REPO = os.environ.get("CHETAK_ADAPTER_REPO", "").strip()
DEFAULT_BASE_MODEL = os.environ.get("CHETAK_BASE_MODEL", "Qwen/Qwen2.5-7B-Instruct").strip()
CPU_COUNT = os.cpu_count() or 4
CPU_THREADS = int(os.environ.get("CHETAK_N_THREADS", str(min(CPU_COUNT, 8))))

torch.set_num_threads(CPU_THREADS)

DEFAULT_GO_SYSTEM = (
    "You are Chetak GO, a fast, helpful everyday AI assistant created by Ananta Labs India. "
    "Answer everyday, practical, writing, coding, math, and general questions clearly and naturally. "
    "Use any provided Context faithfully, and never add a References section or citation tags."
)

HYBRID_DRAFT_SYSTEM = (
    "You are Chetak 1.3 Sovereign Core (7B) by Ananta Labs India. Output a concise, rigorous "
    "scientific and general draft containing key facts, governing equations in $$...$$ LaTeX "
    "when relevant, explicit SI units, and epistemic markers ([VERIFIED FACT] or "
    "[THEORETICAL INTERPRETATION]). Keep it brief, structured, and accurate."
)

state: Dict[str, Any] = {
    "model": None,
    "tokenizer": None,
    "status": "initializing",
    "error": None,
    "model_name": "Chetak 1.3 (7B)",
    "base_model": DEFAULT_BASE_MODEL,
    "adapter_loaded": None,
    "merged_layers": 0,
    "adapter_parameters": 0,
    "total_parameters": 0,
    "load_seconds": None,
    "started_at": time.time(),
}

_gen_lock = threading.Lock()
_loader_started = False
_loader_guard = threading.Lock()


def _detect_model_variant(base_model_name: str) -> str:
    upper = (base_model_name or "").upper()
    for tag in ("14B", "8B", "7B", "4B", "3.8B", "3B", "1.5B", "0.5B"):
        if tag in upper:
            return tag
    return "7B"


def _find_adapter_dir() -> Optional[Path]:
    for candidate in (BASE_DIR / "adapter", BASE_DIR):
        if (candidate / "adapter_config.json").exists() and (candidate / "adapter_model.safetensors").exists():
            return candidate
    if CHETAK_ADAPTER_REPO:
        dl = snapshot_download(repo_id=CHETAK_ADAPTER_REPO)
        p = Path(dl)
        if (p / "adapter_config.json").exists():
            return p
    return None


def _merge_lora_cpu(model: Any, adapter_dir: Path) -> tuple[int, int]:
    """Merge a PEFT LoRA adapter strictly on CPU with low peak RAM."""
    cfg = json.loads((adapter_dir / "adapter_config.json").read_text(encoding="utf-8"))
    r = float(cfg.get("r", 64))
    alpha = float(cfg.get("lora_alpha", r))
    scale = alpha / r if r > 0 else 1.0

    weights_path = adapter_dir / "adapter_model.safetensors"
    tensors = load_safetensors_file(str(weights_path), device="cpu")
    adapter_params = int(sum(t.numel() for t in tensors.values()))
    merged = 0
    with torch.no_grad():
        for key in list(tensors.keys()):
            if not key.endswith(".lora_A.weight"):
                continue
            lora_a = tensors.get(key)
            key_b = key[:-len(".lora_A.weight")] + ".lora_B.weight"
            lora_b = tensors.get(key_b)
            if lora_a is None or lora_b is None:
                continue
            module_path = key[:-len(".lora_A.weight")]
            if module_path.startswith("base_model.model."):
                module_path = module_path[len("base_model.model."):]
            target_param = model.get_parameter(f"{module_path}.weight")
            delta = (lora_b.to(torch.float32) @ lora_a.to(torch.float32)) * scale
            target_param.data.add_(delta.to(device=target_param.device, dtype=target_param.dtype))
            del delta
            merged += 1
    del tensors
    gc.collect()
    return merged, adapter_params


def _audit_equations_sympy(text: str) -> Dict[str, int]:
    """Lightweight safe SymPy verifier for $$...$$ / $...$ equations containing '='."""
    if not text:
        return {
            "total_equations_detected": 0,
            "valid_syntax_count": 0,
            "mathematically_correct_count": 0,
        }

    block_eqs = re.findall(r"\$\$([\s\S]{3,240}?)\$\$", text)
    inline_eqs = re.findall(r"(?<!\$)\$(?!\$)([^$\n]{3,160}?)\$(?!\$)", text)
    candidates = [e.strip() for e in (block_eqs + inline_eqs) if "=" in e]

    if not candidates:
        return {
            "total_equations_detected": 0,
            "valid_syntax_count": 0,
            "mathematically_correct_count": 0,
        }

    try:
        import sympy as sp
        from sympy.parsing.sympy_parser import (
            convert_xor,
            implicit_multiplication_application,
            parse_expr,
            standard_transformations,
        )
    except Exception:
        return {
            "total_equations_detected": len(candidates),
            "valid_syntax_count": 0,
            "mathematically_correct_count": 0,
        }

    transforms = standard_transformations + (implicit_multiplication_application, convert_xor)
    allowed_locals = {
        "sqrt": sp.sqrt,
        "sin": sp.sin,
        "cos": sp.cos,
        "tan": sp.tan,
        "exp": sp.exp,
        "log": sp.log,
        "ln": sp.log,
        "pi": sp.pi,
        "abs": sp.Abs,
    }

    def _norm(expr: str) -> str:
        s = expr.replace("\\times", "*").replace("\\cdot", "*").replace("×", "*").replace("÷", "/")
        s = s.replace("\\pi", "pi").replace("\\ln", "ln").replace("\\log", "log").replace("\\exp", "exp")
        s = s.replace("\\sin", "sin").replace("\\cos", "cos").replace("\\tan", "tan")
        # Handle simple \frac{a}{b} and \sqrt{a}
        for _ in range(3):
            s = re.sub(r"\\frac\{([^{}]+)\}\{([^{}]+)\}", r"((\1)/(\2))", s)
            s = re.sub(r"\\sqrt\{([^{}]+)\}", r"sqrt(\1)", s)
        s = s.replace("\\left", "").replace("\\right", "").replace("{", "(").replace("}", ")")
        s = re.sub(r"\\[a-zA-Z]+", "", s)
        return s.strip()

    def _is_unsafe(expr: str) -> bool:
        if len(expr) > 220:
            return True
        if "__" in expr or re.search(r"\b(import|eval|exec|open|os|sys|lambda)\b", expr, re.I):
            return True
        # Reject huge integer exponents (DoS protection)
        if re.search(r"\*\*\s*\d{4,}|\^\s*\d{4,}", expr):
            return True
        return False

    detected = 0
    valid_syntax = 0
    correct = 0

    for eq in candidates[:12]:
        parts = eq.split("=")
        if len(parts) < 2:
            continue
        lhs_raw, rhs_raw = parts[-2].strip(), parts[-1].strip()
        lhs_s, rhs_s = _norm(lhs_raw), _norm(rhs_raw)
        if not lhs_s or not rhs_s or _is_unsafe(lhs_s) or _is_unsafe(rhs_s):
            continue
        detected += 1
        try:
            lhs = parse_expr(lhs_s, local_dict=allowed_locals, transformations=transforms, evaluate=True)
            rhs = parse_expr(rhs_s, local_dict=allowed_locals, transformations=transforms, evaluate=True)
            valid_syntax += 1
            diff = lhs - rhs
            if diff.free_symbols:
                if sp.simplify(diff) == 0:
                    correct += 1
            else:
                lv = complex(lhs.evalf())
                rv = complex(rhs.evalf())
                if lv.imag == 0 and rv.imag == 0:
                    tol = max(abs(lv.real), abs(rv.real), 1.0) * 1e-2
                    if abs(lv.real - rv.real) <= tol:
                        correct += 1
                elif abs(lv - rv) <= max(abs(lv), abs(rv), 1.0) * 1e-2:
                    correct += 1
        except Exception:
            continue

    return {
        "total_equations_detected": detected,
        "valid_syntax_count": valid_syntax,
        "mathematically_correct_count": correct,
    }


def _load_model_worker() -> None:
    t0 = time.time()
    try:
        state["status"] = "loading"
        adapter_dir = _find_adapter_dir()
        base_model_name = DEFAULT_BASE_MODEL

        if adapter_dir is not None:
            cfg = json.loads((adapter_dir / "adapter_config.json").read_text(encoding="utf-8"))
            cfg_base = cfg.get("base_model_name_or_path")
            if cfg_base:
                base_model_name = str(cfg_base).strip()

        state["base_model"] = base_model_name
        model_variant = _detect_model_variant(base_model_name)
        print(f"[STARTUP] Loading tokenizer from {base_model_name}...", flush=True)
        tokenizer = AutoTokenizer.from_pretrained(base_model_name, trust_remote_code=True)
        if tokenizer.pad_token is None:
            tokenizer.pad_token = tokenizer.eos_token

        print(f"[STARTUP] Loading base model {base_model_name} on CPU (bfloat16, low_cpu_mem_usage=True)...", flush=True)
        base_model = AutoModelForCausalLM.from_pretrained(
            base_model_name,
            dtype=torch.bfloat16,
            low_cpu_mem_usage=True,
            trust_remote_code=True,
        )

        adapter_params = 0
        if adapter_dir is not None:
            print(f"[STARTUP] Merging Chetak LoRA adapter strictly on CPU from {adapter_dir}...", flush=True)
            merged_layers, adapter_params = _merge_lora_cpu(base_model, adapter_dir)
            model = base_model
            state["adapter_loaded"] = f"chetak-{model_variant}-lora ({adapter_dir.name})"
            state["merged_layers"] = merged_layers
            state["model_name"] = f"Chetak 1.3 ({model_variant})"
        else:
            model = base_model
            state["adapter_loaded"] = "base-only"
            state["merged_layers"] = 0
            state["model_name"] = f"Chetak ({model_variant})"

        model.eval()
        base_params = int(sum(p.numel() for p in model.parameters()))
        state["tokenizer"] = tokenizer
        state["model"] = model
        state["adapter_parameters"] = adapter_params
        state["total_parameters"] = base_params + adapter_params
        state["status"] = "ready"
        state["load_seconds"] = round(time.time() - t0, 2)
        gc.collect()
        print(
            f"[READY] {state['model_name']} loaded in {state['load_seconds']}s "
            f"({state['total_parameters'] / 1_000_000_000:.2f}B params incl. LoRA, "
            f"merged_layers={state['merged_layers']}, adapter={state['adapter_loaded']}, "
            f"cpu_threads={CPU_THREADS})",
            flush=True,
        )
    except Exception as exc:
        state["status"] = "error"
        state["error"] = str(exc)
        print(f"[ERROR] Failed to load model: {exc}\n{traceback.format_exc()}", flush=True)


def _ensure_loader_started() -> None:
    global _loader_started
    with _loader_guard:
        if not _loader_started:
            _loader_started = True
            threading.Thread(target=_load_model_worker, daemon=True).start()


def _wait_for_model(timeout_s: float = 90.0) -> bool:
    deadline = time.time() + timeout_s
    while state["model"] is None and state["status"] != "error" and time.time() < deadline:
        time.sleep(0.4)
    return state["model"] is not None


def _prepare_messages(messages_json: str, grounding_context: str) -> List[Dict[str, str]]:
    parsed: List[Dict[str, str]] = []
    try:
        raw = json.loads(messages_json) if messages_json else []
        if isinstance(raw, list):
            for item in raw[-8:]:
                if isinstance(item, dict):
                    role = str(item.get("role", "user")).strip().lower()
                    content = str(item.get("content", "")).strip()
                    if role in ("system", "user", "assistant") and content:
                        parsed.append({"role": role, "content": content})
    except Exception:
        parsed = []

    if not parsed:
        text = (messages_json or "").strip()
        if text:
            parsed = [{"role": "user", "content": text}]

    if not any(m["role"] == "system" for m in parsed):
        parsed.insert(0, {"role": "system", "content": DEFAULT_GO_SYSTEM})

    ctx = (grounding_context or "").strip()
    if ctx:
        for i in range(len(parsed) - 1, -1, -1):
            if parsed[i]["role"] == "user":
                parsed[i] = {
                    "role": "user",
                    "content": f"Context:\n{ctx[:2400]}\n\nUser Request:\n{parsed[i]['content']}",
                }
                break
    return parsed


def _run_stream(
    messages: List[Dict[str, str]],
    max_new_tokens: int,
    temperature: float,
    device: str,
) -> Generator[str, None, None]:
    model = state["model"]
    tokenizer = state["tokenizer"]
    prompt_text = tokenizer.apply_chat_template(
        messages,
        tokenize=False,
        add_generation_prompt=True,
    )
    inputs = tokenizer(prompt_text, return_tensors="pt", truncation=True, max_length=2048).to(device)
    streamer = TextIteratorStreamer(tokenizer, skip_prompt=True, skip_special_tokens=True)

    do_sample = temperature > 0.05
    gen_kwargs: Dict[str, Any] = {
        **inputs,
        "max_new_tokens": max_new_tokens,
        "streamer": streamer,
        "pad_token_id": tokenizer.eos_token_id,
        "eos_token_id": tokenizer.eos_token_id,
        "repetition_penalty": 1.08,
        "use_cache": True,
        "do_sample": do_sample,
    }
    if do_sample:
        gen_kwargs["temperature"] = max(temperature, 1e-3)
        gen_kwargs["top_p"] = 0.9

    gen_error: List[Exception] = []

    def _worker():
        try:
            with torch.inference_mode():
                model.generate(**gen_kwargs)
        except Exception as exc:
            gen_error.append(exc)

    thread = threading.Thread(target=_worker, daemon=True)
    thread.start()

    accumulated = ""
    last_yield_time = 0.0
    last_yield_len = 0

    for new_text in streamer:
        if not new_text:
            continue
        accumulated += new_text
        now = time.time()
        if (len(accumulated) - last_yield_len) >= 16 or (now - last_yield_time) >= 0.025:
            yield accumulated
            last_yield_time = now
            last_yield_len = len(accumulated)

    thread.join(timeout=2.0)
    if gen_error:
        raise gen_error[0]
    if accumulated:
        yield accumulated


def _stream_on_gpu_impl(
    messages: List[Dict[str, str]],
    max_new_tokens: int,
    temperature: float,
) -> Generator[str, None, None]:
    model = state["model"]
    target_device = "cuda" if torch.cuda.is_available() else "cpu"
    moved_to_cuda = False
    try:
        if target_device == "cuda":
            model.to("cuda", dtype=torch.bfloat16)
            moved_to_cuda = True
        yield from _run_stream(messages, max_new_tokens, temperature, target_device)
    finally:
        if moved_to_cuda:
            try:
                model.to("cpu")
                torch.cuda.empty_cache()
            except Exception:
                pass


_stream_on_gpu = spaces.GPU(duration=60)(_stream_on_gpu_impl) if spaces is not None else _stream_on_gpu_impl


def _stream_on_cpu(
    messages: List[Dict[str, str]],
    max_new_tokens: int,
    temperature: float,
) -> Generator[str, None, None]:
    model = state["model"]
    try:
        model.to("cpu")
    except Exception:
        pass
    yield from _run_stream(messages, max_new_tokens, temperature, "cpu")


def _generate_draft_sync(
    prompt: str,
    mode: str,
    grounding_context: str,
    max_new_tokens: int,
    device: str,
) -> Dict[str, Any]:
    model = state["model"]
    tokenizer = state["tokenizer"]
    user_block = (prompt or "").strip()[:4000]
    ctx = (grounding_context or "").strip()
    if ctx:
        user_block = f"Context:\n{ctx[:2500]}\n\nRequest ({mode or 'general'}):\n{user_block}"

    messages = [
        {"role": "system", "content": HYBRID_DRAFT_SYSTEM},
        {"role": "user", "content": user_block},
    ]
    prompt_text = tokenizer.apply_chat_template(
        messages,
        tokenize=False,
        add_generation_prompt=True,
    )
    inputs = tokenizer(prompt_text, return_tensors="pt", truncation=True, max_length=1536).to(device)
    prompt_len = int(inputs["input_ids"].shape[1])

    t0 = time.perf_counter()
    with torch.inference_mode():
        out_ids = model.generate(
            **inputs,
            max_new_tokens=max_new_tokens,
            temperature=0.15,
            top_p=0.9,
            do_sample=True,
            repetition_penalty=1.08,
            pad_token_id=tokenizer.eos_token_id,
            eos_token_id=tokenizer.eos_token_id,
            use_cache=True,
        )
    latency_s = max(time.perf_counter() - t0, 1e-4)
    completion_tokens = max(0, int(out_ids.shape[1] - prompt_len))
    draft_text = tokenizer.decode(out_ids[0][prompt_len:], skip_special_tokens=True).strip()
    math_audit = _audit_equations_sympy(draft_text)

    return {
        "draft": draft_text,
        "model": state["model_name"],
        "adapter": state["adapter_loaded"] or "ananta_research_ai_v1_3_7b",
        "device": device,
        "total_parameters": state["total_parameters"],
        "latency_ms": round(latency_s * 1000.0, 1),
        "tokens_per_second": round(completion_tokens / latency_s, 2),
        "math_audit": math_audit,
    }


def _generate_hybrid_draft_impl(
    prompt: str,
    mode: str,
    grounding_context: str,
    max_new_tokens: int,
) -> Dict[str, Any]:
    model = state["model"]
    target_device = "cuda" if torch.cuda.is_available() else "cpu"
    moved_to_cuda = False
    try:
        if target_device == "cuda":
            model.to("cuda", dtype=torch.bfloat16)
            moved_to_cuda = True
        return _generate_draft_sync(prompt, mode, grounding_context, max_new_tokens, target_device)
    finally:
        if moved_to_cuda:
            try:
                model.to("cpu")
                torch.cuda.empty_cache()
            except Exception:
                pass


_generate_hybrid_draft_gpu = (
    spaces.GPU(duration=35)(_generate_hybrid_draft_impl)
    if spaces is not None
    else _generate_hybrid_draft_impl
)


def api_health() -> str:
    _ensure_loader_started()
    return json.dumps(
        {
            "ok": True,
            "status": state["status"],
            "ready": state["model"] is not None,
            "is_loaded": state["model"] is not None,
            "model_name": state["model_name"],
            "model": state["model_name"],
            "base_model": state["base_model"],
            "adapter_loaded": state["adapter_loaded"],
            "merged_layers": state["merged_layers"],
            "adapter_parameters": state["adapter_parameters"],
            "total_parameters": state["total_parameters"],
            "load_seconds": state["load_seconds"],
            "uptime_seconds": round(time.time() - state["started_at"], 1),
            "error": state["error"],
        }
    )


def api_hybrid_draft(
    api_key: str,
    prompt: str,
    mode: str,
    grounding_context: str,
    max_tokens: float,
) -> str:
    _ensure_loader_started()
    if API_KEY_REQUIRED and (api_key or "").strip() != API_KEY_REQUIRED:
        raise gr.Error("Unauthorized")

    if not _wait_for_model(timeout_s=90.0):
        err_detail = state["error"] or f"status={state['status']}"
        raise gr.Error(f"Model not ready yet ({err_detail}).")

    clean_prompt = (prompt or "").strip()
    if not clean_prompt:
        raise gr.Error("Prompt is required.")

    safe_tokens = max(48, min(int(max_tokens or 180), 220))
    with _gen_lock:
        try:
            payload = _generate_hybrid_draft_gpu(clean_prompt, mode or "general", grounding_context or "", safe_tokens)
        except Exception as gpu_exc:
            print(f"[HYBRID FALLBACK] ZeroGPU unavailable ({gpu_exc}); running on CPU...", flush=True)
            model = state["model"]
            try:
                model.to("cpu")
            except Exception:
                pass
            payload = _generate_draft_sync(clean_prompt, mode or "general", grounding_context or "", min(safe_tokens, 160), "cpu")
    return json.dumps(payload)


def api_chat(
    api_key: str,
    messages_json: str,
    grounding_context: str,
    temperature: float,
    max_tokens: int,
):
    _ensure_loader_started()
    if API_KEY_REQUIRED and (api_key or "").strip() != API_KEY_REQUIRED:
        raise gr.Error("Unauthorized")

    if not _wait_for_model(timeout_s=90.0):
        err_detail = state["error"] or f"status={state['status']}"
        raise gr.Error(f"Model not ready yet ({err_detail}). Please retry in a moment.")

    prepared = _prepare_messages(messages_json, grounding_context)
    if not any(m["role"] == "user" for m in prepared):
        raise gr.Error("No user message provided.")

    safe_temp = max(0.0, min(float(temperature if temperature is not None else 0.45), 1.5))
    safe_tokens = max(16, min(int(max_tokens or 512), 1024))

    with _gen_lock:
        emitted = False
        try:
            for partial in _stream_on_gpu(prepared, safe_tokens, safe_temp):
                emitted = True
                yield partial
        except Exception as gpu_exc:
            print(f"[FALLBACK] ZeroGPU unavailable ({gpu_exc}); switching to CPU...", flush=True)
            if not emitted:
                for partial in _stream_on_cpu(prepared, min(safe_tokens, 320), safe_temp):
                    yield partial
            else:
                raise


def _gradio_status() -> str:
    if state["total_parameters"] >= 1_000_000_000:
        params_lbl = f"{state['total_parameters'] / 1_000_000_000:.2f}B"
    elif state["total_parameters"]:
        params_lbl = f"{state['total_parameters'] / 1_000_000:.1f}M"
    else:
        params_lbl = "loading"
    load_t = f" ({state['load_seconds']}s)" if state.get("load_seconds") is not None else ""
    err = f" | Error: {state['error']}" if state.get("error") else ""
    return (
        f"Status: **{state['status']}**{load_t} | **{state['model_name']}** "
        f"(`{params_lbl}`, adapter: `{state['adapter_loaded']}`){err}"
    )


def _gradio_quick_test(prompt: str):
    _ensure_loader_started()
    if not _wait_for_model(timeout_s=90.0):
        yield f"Model is still initializing (status: {state['status']}). Please retry shortly."
        return
    p = (prompt or "").strip()
    if not p:
        yield "Enter a prompt to test."
        return
    msgs = [
        {"role": "system", "content": DEFAULT_GO_SYSTEM},
        {"role": "user", "content": p},
    ]
    with _gen_lock:
        emitted = False
        try:
            for partial in _stream_on_gpu(msgs, 384, 0.45):
                emitted = True
                yield partial
        except Exception as gpu_exc:
            print(f"[TEST FALLBACK] ZeroGPU unavailable ({gpu_exc}); using CPU...", flush=True)
            if not emitted:
                for partial in _stream_on_cpu(msgs, 256, 0.45):
                    yield partial


_ensure_loader_started()

with gr.Blocks(title="Chetak 1.3 (7B) — Ananta Labs India") as demo:
    gr.Markdown(
        "# Chetak 1.3 (7.78B) — ZeroGPU Engine\n"
        "Serves **Chetak GO** (`/chat`) and **Chetak 1.2 Stage-1 Sovereign Fusion** (`/hybrid_draft`) "
        "on NVIDIA ZeroGPU with automatic CPU fallback."
    )
    status_md = gr.Markdown(value=_gradio_status)
    health_json_out = gr.Textbox(label="Health JSON", visible=False)
    refresh_btn = gr.Button("Refresh Status")
    refresh_btn.click(fn=_gradio_status, outputs=status_md)
    health_btn = gr.Button("Health Check API", visible=False)
    health_btn.click(fn=api_health, outputs=health_json_out, api_name="health")

    with gr.Row():
        test_in = gr.Textbox(label="Quick Test Prompt", placeholder="Explain the Industrial Revolution in 3 bullets...")
        test_out = gr.Textbox(label="Response", lines=6)
    test_btn = gr.Button("Test")
    test_btn.click(fn=_gradio_quick_test, inputs=test_in, outputs=test_out)

    with gr.Accordion("API Endpoint Inputs", open=False, visible=False):
        api_key_in = gr.Textbox(label="API Key", type="password", value="")
        api_msgs_in = gr.Textbox(label="Messages JSON", value="[]")
        api_ctx_in = gr.Textbox(label="Grounding Context", value="")
        api_temp_in = gr.Number(label="Temperature", value=0.45)
        api_tokens_in = gr.Number(label="Max Tokens", value=512)
        api_out = gr.Textbox(label="API Output")
        api_btn = gr.Button("Run Chat API")
        api_btn.click(
            fn=api_chat,
            inputs=[api_key_in, api_msgs_in, api_ctx_in, api_temp_in, api_tokens_in],
            outputs=api_out,
            api_name="chat",
        )

        hd_api_key_in = gr.Textbox(label="Draft API Key", type="password", value="")
        hd_prompt_in = gr.Textbox(label="Draft Prompt", value="")
        hd_mode_in = gr.Textbox(label="Draft Mode", value="general")
        hd_ctx_in = gr.Textbox(label="Draft Context", value="")
        hd_tokens_in = gr.Number(label="Draft Max Tokens", value=180)
        hd_out = gr.Textbox(label="Draft JSON Output")
        hd_btn = gr.Button("Run Hybrid Draft API")
        hd_btn.click(
            fn=api_hybrid_draft,
            inputs=[hd_api_key_in, hd_prompt_in, hd_mode_in, hd_ctx_in, hd_tokens_in],
            outputs=hd_out,
            api_name="hybrid_draft",
        )

if __name__ == "__main__":
    demo.queue(default_concurrency_limit=2).launch()
