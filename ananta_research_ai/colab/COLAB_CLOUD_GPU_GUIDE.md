# CHETAK v1.2 — Google Colab Cloud GPU Guide (2B–3B Parameters, All Engineering Fields)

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
