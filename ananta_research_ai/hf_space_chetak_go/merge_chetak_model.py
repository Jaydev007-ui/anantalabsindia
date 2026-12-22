"""
Merge Chetak LoRA Adapter (0.5B, 3B, or 7B) into Standalone Hugging Face Weights
===========================================================================
Use this to prepare a merged folder ready to convert to Q4_K_M.gguf for free
deployment on Hugging Face Spaces (ananta_research_ai/hf_space_chetak_go/).

Examples:
    python ananta_research_ai/hf_space_chetak_go/merge_chetak_model.py --variant 0.5b
    python ananta_research_ai/hf_space_chetak_go/merge_chetak_model.py --variant 3b
    python ananta_research_ai/hf_space_chetak_go/merge_chetak_model.py --variant 7b
"""

import argparse
import json
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
MODELS_DIR = BASE_DIR / "models"
LOCAL_FOUNDATION_05B = BASE_DIR / "foundation_model"


def main():
    parser = argparse.ArgumentParser(description="Merge Chetak LoRA adapter for GGUF export.")
    parser.add_argument(
        "--variant",
        choices=["0.5b", "3b", "7b"],
        default="7b",
        help="Which trained Chetak adapter to merge (default: 7b).",
    )
    parser.add_argument(
        "--adapter-dir",
        type=str,
        default=None,
        help="Optional custom LoRA adapter directory path.",
    )
    parser.add_argument(
        "--output-dir",
        type=str,
        default=None,
        help="Optional output directory for merged Hugging Face model.",
    )
    args = parser.parse_args()

    if args.adapter_dir:
        adapter_dir = Path(args.adapter_dir).resolve()
    elif args.variant == "7b":
        adapter_dir = MODELS_DIR / "ananta_research_ai_v1_3_7b"
    elif args.variant == "3b":
        adapter_dir = MODELS_DIR / "ananta_research_ai_v1_2_3b"
    else:
        adapter_dir = MODELS_DIR / "ananta_research_ai_v1_2_optimized"

    if not (adapter_dir / "adapter_config.json").exists():
        raise FileNotFoundError(
            f"Adapter config not found at: {adapter_dir / 'adapter_config.json'}"
        )

    adapter_cfg = json.loads((adapter_dir / "adapter_config.json").read_text(encoding="utf-8"))
    base_name = adapter_cfg.get("base_model_name_or_path", "Qwen/Qwen2.5-0.5B-Instruct")

    if (
        "0.5B" in base_name
        and LOCAL_FOUNDATION_05B.exists()
        and (LOCAL_FOUNDATION_05B / "model.safetensors").exists()
    ):
        foundation_src = str(LOCAL_FOUNDATION_05B)
    else:
        foundation_src = base_name

    output_dir = (
        Path(args.output_dir).resolve()
        if args.output_dir
        else MODELS_DIR / f"chetak_go_{args.variant}_merged"
    )
    output_dir.mkdir(parents=True, exist_ok=True)

    import torch
    from peft import PeftModel
    from transformers import AutoModelForCausalLM, AutoTokenizer

    dtype = torch.float16 if torch.cuda.is_available() else torch.float32
    print(f"[1/4] Loading tokenizer from: {foundation_src}")
    tokenizer = AutoTokenizer.from_pretrained(foundation_src, trust_remote_code=True)

    print(f"[2/4] Loading base model ({dtype}) from: {foundation_src}")
    base_model = AutoModelForCausalLM.from_pretrained(
        foundation_src,
        torch_dtype=dtype,
        low_cpu_mem_usage=True,
        trust_remote_code=True,
    )

    print(f"[3/4] Merging LoRA adapter from: {adapter_dir}")
    peft_model = PeftModel.from_pretrained(base_model, str(adapter_dir))
    merged = peft_model.merge_and_unload()

    print(f"[4/4] Saving standalone model to: {output_dir}")
    merged.save_pretrained(str(output_dir), safe_serialization=True)
    tokenizer.save_pretrained(str(output_dir))

    print("\nDONE! Next steps to create a 4-bit GGUF for Hugging Face Spaces:")
    print(f"  1. python llama.cpp/convert_hf_to_gguf.py \"{output_dir}\" --outfile chetak-go-{args.variant}-f16.gguf --outtype f16")
    print(f"  2. llama-quantize chetak-go-{args.variant}-f16.gguf chetak-go-{args.variant}-q4_k_m.gguf Q4_K_M")
    print("  3. Upload the .gguf to a free Hugging Face Model repo and set CHETAK_GGUF_REPO / CHETAK_GGUF_FILE in your Space.")


if __name__ == "__main__":
    main()
