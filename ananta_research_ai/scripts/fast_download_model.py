"""
ANANTA RESEARCH AI - High-Speed Multi-Threaded Model Downloader
==============================================================
Downloads foundation model weights using 8 concurrent byte-range streams
with automatic retry, resume, and binary concatenation.
"""

import os
import sys
import time
import subprocess
import urllib.request
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor, as_completed

if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding='utf-8')
        sys.stderr.reconfigure(encoding='utf-8')
    except Exception:
        pass

BASE_DIR = Path(__file__).resolve().parent.parent
TARGET_DIR = BASE_DIR / "foundation_model"
TARGET_DIR.mkdir(parents=True, exist_ok=True)
TARGET_FILE = TARGET_DIR / "model.safetensors"

MODEL_URL = "https://www.modelscope.cn/api/v1/models/qwen/Qwen2.5-0.5B-Instruct/repo?Revision=master&FilePath=model.safetensors"
NUM_WORKERS = 8
EXPECTED_SIZE = 988097824  # 988 MB


def download_chunk(part_idx: int, start_byte: int, end_byte: int, chunk_path: Path):
    """Download a single byte range with curl.exe."""
    for attempt in range(1, 5):
        current_size = chunk_path.stat().st_size if chunk_path.exists() else 0
        expected_chunk_size = (end_byte - start_byte) + 1
        
        if current_size == expected_chunk_size:
            print(f"[PART {part_idx}] Already complete ({current_size / 1024 / 1024:.1f} MB)")
            return True
            
        cur_start = start_byte + current_size
        range_str = f"{cur_start}-{end_byte}"
        mode = "-a" if current_size > 0 else "-o"
        
        cmd = [
            "curl.exe",
            "-s",
            "-L",
            "-r", range_str,
            "-o", str(chunk_path) if current_size == 0 else f"{chunk_path}.append",
            MODEL_URL
        ]
        
        ret = subprocess.run(cmd)
        if current_size > 0 and Path(f"{chunk_path}.append").exists():
            with open(chunk_path, "ab") as f_out, open(f"{chunk_path}.append", "rb") as f_in:
                f_out.write(f_in.read())
            Path(f"{chunk_path}.append").unlink(missing_ok=True)
            
        now_size = chunk_path.stat().st_size if chunk_path.exists() else 0
        if now_size == expected_chunk_size:
            print(f"[PART {part_idx}] Done ({now_size / 1024 / 1024:.1f} MB)")
            return True
        else:
            print(f"[PART {part_idx}] Retry {attempt}/4: got {now_size}/{expected_chunk_size} bytes")
            time.sleep(2)
            
    return False


def main():
    if TARGET_FILE.exists() and TARGET_FILE.stat().st_size == EXPECTED_SIZE:
        print(f"Model already fully downloaded: {TARGET_FILE} ({TARGET_FILE.stat().st_size / 1024 / 1024:.1f} MB)")
        return

    print("=== ANANTA RESEARCH AI: High-Speed Model Downloader ===")
    print(f"Target: {TARGET_FILE}")
    print(f"Total Bytes: {EXPECTED_SIZE} ({EXPECTED_SIZE / 1024 / 1024:.1f} MB)")
    print(f"Workers: {NUM_WORKERS} parallel range streams\n")

    chunk_size = EXPECTED_SIZE // NUM_WORKERS
    tasks = []
    chunk_files = []

    for i in range(NUM_WORKERS):
        start = i * chunk_size
        end = (start + chunk_size - 1) if i < NUM_WORKERS - 1 else (EXPECTED_SIZE - 1)
        part_file = TARGET_DIR / f"model.safetensors.part_{i}"
        chunk_files.append(part_file)
        tasks.append((i, start, end, part_file))

    start_time = time.time()

    with ThreadPoolExecutor(max_workers=NUM_WORKERS) as executor:
        futures = {executor.submit(download_chunk, t[0], t[1], t[2], t[3]): t[0] for t in tasks}
        for future in as_completed(futures):
            part_id = futures[future]
            try:
                res = future.result()
                if not res:
                    print(f"[ERROR] Part {part_id} failed!")
            except Exception as e:
                print(f"[ERROR] Part {part_id} error: {e}")

    # Verify all parts
    all_ok = True
    for idx, (i, start, end, part_file) in enumerate(tasks):
        expected_len = (end - start) + 1
        actual_len = part_file.stat().st_size if part_file.exists() else 0
        if actual_len != expected_len:
            print(f"[FAIL] Part {idx}: expected {expected_len}, got {actual_len}")
            all_ok = False

    if not all_ok:
        print("[ERROR] One or more parts failed to download. Please re-run to resume.")
        sys.exit(1)

    print("\nAll 8 chunks downloaded successfully! Concatenating parts into final model...")
    with open(TARGET_FILE, "wb") as f_out:
        for part_file in chunk_files:
            with open(part_file, "rb") as f_in:
                while True:
                    data = f_in.read(1048576)  # 1MB buffer
                    if not data:
                        break
                    f_out.write(data)
            part_file.unlink(missing_ok=True)

    elapsed = time.time() - start_time
    final_size = TARGET_FILE.stat().st_size
    speed_mb = (final_size / 1024 / 1024) / max(elapsed, 1)

    print(f"\n=======================================================")
    print(f"[SUCCESS] Foundation model weights ready at {TARGET_FILE}")
    print(f"Final Size: {final_size / 1024 / 1024:.1f} MB in {elapsed:.1f}s (Speed: {speed_mb:.2f} MB/s)")
    print(f"=======================================================\n")


if __name__ == "__main__":
    main()
