# Reproducible local LLM setup for NIU Engine NPC dialogue (CPU-friendly, zero Ollama/admin required)
# Downloads llama.cpp b13751 win-cpu-x64 (26.5 MB) + Qwen2.5-1.5B-Instruct Q4_K_M GGUF (~1.04 GB) into tools/llm/
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$llmDir = Join-Path $root 'tools\llm'
$binDir = Join-Path $llmDir 'bin'
$modDir = Join-Path $llmDir 'models'
New-Item -ItemType Directory -Force -Path $binDir, $modDir | Out-Null

$zipUrl = 'https://github.com/ggml-org/llama.cpp/releases/download/b13751/llama-b13751-bin-win-cpu-x64.zip'
$zipPath = Join-Path $llmDir 'llama-cpu.zip'
$serverExe = Join-Path $binDir 'llama-server.exe'

if (-not (Test-Path $serverExe)) {
    Write-Host "[llm] Downloading llama.cpp b13751 win-cpu-x64..."
    curl.exe -L --fail --retry 3 -o $zipPath $zipUrl
    if ($LASTEXITCODE -ne 0) { throw "Failed to download llama.cpp zip" }
    Expand-Archive -Path $zipPath -DestinationPath $binDir -Force
    Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
    # Flatten nested folder if zip contained one
    if (-not (Test-Path $serverExe)) {
        $found = Get-ChildItem -Path $binDir -Recurse -Filter 'llama-server.exe' | Select-Object -First 1
        if ($found) {
            Copy-Item -Path (Join-Path $found.DirectoryName '*') -Destination $binDir -Recurse -Force
        }
    }
    if (-not (Test-Path $serverExe)) { throw "llama-server.exe missing after extraction" }
}
Write-Host "[llm] Runtime ready: $serverExe"

$modelUrl = 'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf'
$modelPath = Join-Path $modDir 'qwen2.5-1.5b-instruct-q4_k_m.gguf'
if (-not (Test-Path $modelPath) -or (Get-Item $modelPath).Length -lt 900MB) {
    Write-Host "[llm] Downloading Qwen2.5-1.5B-Instruct-Q4_K_M.gguf (~1.04 GB)..."
    curl.exe -L --fail --retry 3 -C - -o $modelPath $modelUrl
    if ($LASTEXITCODE -ne 0) { throw "Failed to download GGUF model" }
}
$mb = [math]::Round((Get-Item $modelPath).Length / 1MB, 1)
Write-Host "[llm] Model ready: $modelPath ($mb MB)"
