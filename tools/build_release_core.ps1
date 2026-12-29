# Build niu-core.exe in release mode and stage it (plus native runtime DLLs) into shell/resources/core/.
# Auto-detects VS 2022 MSVC + local Chrono/DEM/FSI-SPH/Cantera/Reaktoro SDKs.
$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$manifestPath = Join-Path $repoRoot 'engine-bin\Cargo.toml'
$stageScript = Join-Path $repoRoot 'shell\scripts\stage-core.mjs'
$vcvars = 'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat'
$chronoLibDir = Join-Path $repoRoot 'build\chrono-ninja\lib'
$hasCore = Test-Path (Join-Path $chronoLibDir 'Chrono_core.lib')
$hasDem = Test-Path (Join-Path $chronoLibDir 'Chrono_dem.lib')
$hasFsi = Test-Path (Join-Path $chronoLibDir 'Chrono_fsisph.lib')

if ((Test-Path $vcvars) -and $hasCore) {
    $features = @('chem')
    if ($hasCore -and $hasDem) { $features += 'chrono' }
    if ($hasFsi) { $features += 'sph' }
    $featArg = $features -join ','
    Write-Host "[niu] Building native MSVC release core (--features $featArg)..."
    $batPath = Join-Path $repoRoot 'build\_build_release_core.bat'
    New-Item -ItemType Directory -Force -Path (Join-Path $repoRoot 'build') | Out-Null
    $batContent = @"
@echo off
call "$vcvars"
if errorlevel 1 exit /b %errorlevel%
set "PATH=$repoRoot\build\chrono-runtime;%PATH%"
cargo build --release --target x86_64-pc-windows-msvc --manifest-path "$manifestPath" --features $featArg
exit /b %ERRORLEVEL%
"@
    Set-Content -Path $batPath -Value $batContent -Encoding ASCII
    cmd.exe /c "`"$batPath`""
    $rc = $LASTEXITCODE
    Remove-Item -Force $batPath -ErrorAction SilentlyContinue
    if ($rc -ne 0) {
        exit $rc
    }
} else {
    if (-not (Get-Command gcc.exe -ErrorAction SilentlyContinue) -and (Test-Path 'C:\mingw64\bin\gcc.exe')) {
        $env:PATH = "C:\mingw64\bin;$env:PATH"
    }
    Write-Host "[niu] Building GNU release core (native Chrono SDK not present): $manifestPath"
    cargo build --release --manifest-path $manifestPath
    if ($LASTEXITCODE -ne 0) {
        exit $LASTEXITCODE
    }
}

Write-Host "[niu] Staging release core via: $stageScript"
node $stageScript
if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
}

Write-Host "[niu] Release core built and staged."
