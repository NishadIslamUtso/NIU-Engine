# Build niu-core.exe in release mode and stage it into shell/resources/core/.
$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$manifestPath = Join-Path $repoRoot 'engine-bin\Cargo.toml'
$stageScript = Join-Path $repoRoot 'shell\scripts\stage-core.mjs'

if (-not (Get-Command gcc.exe -ErrorAction SilentlyContinue) -and (Test-Path 'C:\mingw64\bin\gcc.exe')) {
    $env:PATH = "C:\mingw64\bin;$env:PATH"
}

Write-Host "[niu] Building release core: $manifestPath"
cargo build --release --manifest-path $manifestPath
if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
}

Write-Host "[niu] Staging release core via: $stageScript"
node $stageScript
if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
}

Write-Host "[niu] Release core built and staged."
