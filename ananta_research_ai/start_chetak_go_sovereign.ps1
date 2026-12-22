param(
    [switch]$Tunnel,
    [int]$Port = 8000,
    [string]$BindHost = "0.0.0.0",
    [string]$Variant = "auto"
)

$ErrorActionPreference = "Stop"

# Move to repo root (parent of ananta_research_ai)
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = Split-Path -Parent $ScriptDir
Set-Location $RepoRoot

$env:CHETAK_ENABLE_LORA = "1"
$env:CHETAK_MODEL_VARIANT = $Variant

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " Chetak GO Sovereign Model Server (Zero Third-Party APIs)" -ForegroundColor Cyan
Write-Host " Variant : $Variant (auto-loads 7B if present, else 3B, else 0.5B)" -ForegroundColor Green
Write-Host " Listen  : http://${BindHost}:${Port}" -ForegroundColor Green
Write-Host "==========================================================" -ForegroundColor Cyan

$TunnelProc = $null
if ($Tunnel) {
    $Cloudflared = Get-Command cloudflared -ErrorAction SilentlyContinue
    if ($Cloudflared) {
        Write-Host "[Tunnel] Starting Cloudflare Quick Tunnel for http://127.0.0.1:${Port} ..." -ForegroundColor Yellow
        Write-Host "[Tunnel] Copy the https://*.trycloudflare.com URL into Vercel env: CHETAK_GO_SOVEREIGN_URL" -ForegroundColor Yellow
        $TunnelProc = Start-Process -FilePath $Cloudflared.Source -ArgumentList "tunnel", "--url", "http://127.0.0.1:${Port}" -NoNewWindow -PassThru
    } else {
        Write-Host "[Tunnel] 'cloudflared' not found in PATH. Install it from https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/" -ForegroundColor Red
    }
}

try {
    python -m uvicorn ananta_research_ai.service.app:app --host $BindHost --port $Port
} finally {
    if ($TunnelProc -and -not $TunnelProc.HasExited) {
        Stop-Process -Id $TunnelProc.Id -Force -ErrorAction SilentlyContinue
    }
}
