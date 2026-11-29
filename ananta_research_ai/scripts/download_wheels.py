"""
Robust PyPI Wheel Downloader with chunk streaming and resume support
"""
import os
import sys
import json
import time
from pathlib import Path
import urllib.request
import certifi
import ssl

if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding='utf-8')
        sys.stderr.reconfigure(encoding='utf-8')
    except Exception:
        pass

ssl_context = ssl.create_default_context(cafile=certifi.where())
WHEELS_DIR = Path(__file__).resolve().parent.parent / "wheels"
WHEELS_DIR.mkdir(parents=True, exist_ok=True)

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)"
}

def get_wheel_url(package_name: str, preferred_version: str = None) -> tuple[str, str]:
    api_url = f"https://pypi.org/pypi/{package_name}/json"
    req = urllib.request.Request(api_url, headers=HEADERS)
    with urllib.request.urlopen(req, context=ssl_context, timeout=20) as resp:
        data = json.loads(resp.read().decode('utf-8'))
        
    version = preferred_version or data["info"]["version"]
    urls = data.get("releases", {}).get(version, []) or data.get("urls", [])
    
    # Priority for Windows x64:
    # 1. cp313-cp313-win_amd64
    # 2. cp310-abi3-win_amd64 / cp38-abi3-win_amd64 / cp39-abi3-win_amd64
    # 3. py3-none-any
    # 4. any win_amd64
    
    candidates = [u for u in urls if u["packagetype"] == "bdist_wheel"]
    
    best_candidate = None
    for pattern in ["cp313-cp313-win_amd64", "abi3-win_amd64", "py3-none-any", "py2.py3-none-any", "win_amd64"]:
        for c in candidates:
            if pattern in c["filename"]:
                best_candidate = c
                break
        if best_candidate:
            break
            
    if not best_candidate and candidates:
        best_candidate = candidates[0]
        
    if not best_candidate:
        raise ValueError(f"No suitable wheel found for {package_name} {version}")
        
    return best_candidate["filename"], best_candidate["url"]


def download_file(filename: str, url: str) -> Path:
    dest_path = WHEELS_DIR / filename
    if dest_path.exists() and dest_path.stat().st_size > 1000:
        print(f"[CACHE] {filename} already exists ({dest_path.stat().st_size / 1024:.1f} KB)")
        return dest_path

    print(f"[DOWNLOAD] {filename} from {url[:60]}...")
    req = urllib.request.Request(url, headers=HEADERS)
    
    temp_path = dest_path.with_suffix(".part")
    start_time = time.time()
    
    with urllib.request.urlopen(req, context=ssl_context, timeout=40) as resp:
        total_size = int(resp.headers.get('Content-Length', 0))
        downloaded = 0
        with open(temp_path, "wb") as f:
            while True:
                chunk = resp.read(65536)
                if not chunk:
                    break
                f.write(chunk)
                downloaded += len(chunk)
                
    temp_path.rename(dest_path)
    dur = time.time() - start_time
    print(f"[SUCCESS] Saved {filename} ({dest_path.stat().st_size / 1024:.1f} KB in {dur:.1f}s)")
    return dest_path


if __name__ == "__main__":
    packages = sys.argv[1:]
    if not packages:
        packages = ["tokenizers", "huggingface-hub", "transformers", "peft", "accelerate"]
    for pkg in packages:
        try:
            fn, u = get_wheel_url(pkg)
            download_file(fn, u)
        except Exception as e:
            print(f"[ERROR] Failed to download {pkg}: {e}")
