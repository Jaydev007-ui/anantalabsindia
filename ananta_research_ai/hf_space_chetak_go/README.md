---
title: Chetakai
emoji: 🔥
colorFrom: purple
colorTo: red
sdk: gradio
sdk_version: 6.34.0
python_version: '3.12'
app_file: app.py
pinned: false
---

# Chetakai — CHETAK v1.3 (7.78B) on NVIDIA ZeroGPU

Serves **CHETAK v1.3 (7B)** (`Qwen/Qwen2.5-7B-Instruct` + LoRA `r=64, alpha=128`, ~7.78B total parameters with adapter) on Hugging Face Spaces **ZeroGPU (`zero-a10g`)** for both:
- **Chetak GO** (`/gradio_api/call/chat` — streaming SSE)
- **Chetak 1.2 Stage-1 Sovereign Core Fusion** (`/gradio_api/call/hybrid_draft` — concise draft + SymPy equation verification fused with NVIDIA NIM)
- **Health** (`/gradio_api/call/health` — JSON status)

## Uploading Updates from Local Staging
Run from the repo root with a Hugging Face **Write** token:
```powershell
$env:HF_TOKEN="hf_..."
python ananta_research_ai/hf_space_chetak_go/deploy_to_hf_space.py
```
