$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$toolsDir = Join-Path $root 'tools'
$mmDir = Join-Path $toolsDir 'micromamba'
$mmExe = Join-Path $mmDir 'micromamba.exe'
$ninjaDir = Join-Path $toolsDir 'ninja'
$ninjaExe = Join-Path $ninjaDir 'ninja.exe'

New-Item -ItemType Directory -Force -Path $mmDir, $ninjaDir | Out-Null

# 1. Download portable micromamba (win-64) if missing
if (-not (Test-Path $mmExe)) {
    Write-Host "[sdk] Downloading portable micromamba..."
    $mmTar = Join-Path $mmDir 'micromamba.tar.bz2'
    curl.exe -fSL --max-time 120 -o $mmTar "https://micro.mamba.pm/api/micromamba/win-64/latest"
    if ($LASTEXITCODE -ne 0) { throw "micromamba download failed" }
    tar -xjf $mmTar -C $mmDir Library/bin/micromamba.exe
    if (Test-Path (Join-Path $mmDir 'Library\bin\micromamba.exe')) {
        Move-Item -Force (Join-Path $mmDir 'Library\bin\micromamba.exe') $mmExe
        Remove-Item -Recurse -Force (Join-Path $mmDir 'Library') -ErrorAction SilentlyContinue
    }
    Remove-Item -Force $mmTar -ErrorAction SilentlyContinue
}
Write-Host ("[sdk] micromamba: " + (& $mmExe --version))

# 2. Install ninja via micromamba from conda-forge (reliable CDN, avoids GitHub release resets)
$env:MAMBA_ROOT_PREFIX = Join-Path $mmDir 'root'
$chemEnv = Join-Path $toolsDir 'conda-envs\reaktoro-build'
New-Item -ItemType Directory -Force -Path (Join-Path $toolsDir 'conda-envs') | Out-Null

# Check free disk space
$freeGb = [math]::Round((Get-PSDrive C).Free / 1GB, 2)
Write-Host "[sdk] C: free space before conda installs: ${freeGb} GB"
if ($freeGb -lt 6) {
    throw "Insufficient free disk space on C: (${freeGb} GB < 6 GB)"
}

# 3. Create conda-forge env with modern Reaktoro (2.12+ matching fmt 12 / spdlog 1.17), ThermoFun 0.6+, Cantera C++ libs, pkg-config, ninja
if (-not (Test-Path (Join-Path $chemEnv 'Library\lib\Reaktoro.lib'))) {
    Write-Host "[sdk] Installing reaktoro>=2.12 + thermofun>=0.6 + libcantera-devel + cantera + pkg-config + ninja..."
    & $mmExe create -y -p $chemEnv -c conda-forge --no-shortcuts "reaktoro>=2.12" "thermofun>=0.6" libcantera-devel cantera pkg-config ninja
    if ($LASTEXITCODE -ne 0) { throw "micromamba chem env failed ($LASTEXITCODE)" }
} else {
    Write-Host "[sdk] Chem env already present: $chemEnv"
}
$condNinja = Join-Path $chemEnv 'Library\bin\ninja.exe'
if ((Test-Path $condNinja) -and (-not (Test-Path $ninjaExe))) {
    Copy-Item -Force $condNinja $ninjaExe
}
if (Test-Path $ninjaExe) { Write-Host ("[sdk] ninja: " + (& $ninjaExe --version)) }

# Patch Reaktoro Model.hpp for MSVC 19.44+ C2040 on unused parameter pack name in alias templates
$reaktoroModelHpp = Join-Path $chemEnv 'Library\include\Reaktoro\Core\Model.hpp'
if (Test-Path $reaktoroModelHpp) {
    $modelTxt = Get-Content -Raw $reaktoroModelHpp
    $patched = $modelTxt -replace 'Fn<void\(ResultRef res, Args\.\.\. args\)>', 'Fn<void(ResultRef res, Args...)>' `
                         -replace 'Fn<Result\(Args\.\.\. args\)>', 'Fn<Result(Args...)>'
    if ($patched -ne $modelTxt) {
        Set-Content -Path $reaktoroModelHpp -Value $patched -NoNewline
        Write-Host "[sdk] Patched Reaktoro Model.hpp for MSVC 19.44+"
    }
}

# 4. Mirror Eigen 3.4 headers -> tools/eigen-3.4.0/
$eigenSrc = Join-Path $chemEnv 'Library\include\eigen3'
$eigenDst = Join-Path $toolsDir 'eigen-3.4.0'
if ((Test-Path (Join-Path $eigenSrc 'Eigen\Core')) -and (-not (Test-Path (Join-Path $eigenDst 'Eigen\Core')))) {
    Write-Host "[sdk] Mirroring Eigen 3.4.0 -> $eigenDst"
    New-Item -ItemType Directory -Force -Path $eigenDst | Out-Null
    Copy-Item -Recurse -Force (Join-Path $eigenSrc '*') $eigenDst
}

# 5. Inspect & mirror Cantera lib/dll/data -> build/cantera-install/
$ctLibDst = Join-Path $root 'build\cantera-install\lib'
$ctDataDst = Join-Path $root 'build\cantera-install\data'
New-Item -ItemType Directory -Force -Path $ctLibDst, $ctDataDst | Out-Null
Write-Host "[sdk] Cantera libs in conda env:"
Get-ChildItem (Join-Path $chemEnv 'Library\lib') -Filter '*cantera*' -ErrorAction SilentlyContinue | ForEach-Object {
    Write-Host "  lib: $($_.Name) ($([math]::Round($_.Length/1MB,2)) MB)"
    Copy-Item -Force $_.FullName (Join-Path $ctLibDst $_.Name)
}
Get-ChildItem (Join-Path $chemEnv 'Library\bin') -Filter '*cantera*' -ErrorAction SilentlyContinue | ForEach-Object {
    Write-Host "  bin: $($_.Name) ($([math]::Round($_.Length/1MB,2)) MB)"
    Copy-Item -Force $_.FullName (Join-Path $ctLibDst $_.Name)
}
$gri = Get-ChildItem $chemEnv -Recurse -Filter 'gri30.yaml' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($gri) {
    Copy-Item -Force $gri.FullName (Join-Path $ctDataDst 'gri30.yaml')
    Write-Host "  data: $($gri.FullName) -> $ctDataDst\gri30.yaml"
}

# 6. Install minimal CUDA toolkit (nvcc + cudart + nvrtc + cublas + cusparse + cccl) into tools/cuda-root
$cudaEnv = Join-Path $toolsDir 'cuda-root'
$nvccFound = Get-ChildItem $cudaEnv -Recurse -Filter 'nvcc.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $nvccFound) {
    Write-Host "[sdk] Installing cuda-nvcc + cuda-cudart-dev + cuda-nvrtc-dev + libcublas-dev + libcusparse-dev + cuda-cccl into $cudaEnv..."
    & $mmExe create -y -p $cudaEnv -c conda-forge --no-shortcuts "cuda-nvcc=12.*" "cuda-cudart-dev=12.*" "cuda-nvrtc-dev=12.*" "libcublas-dev=12.*" "libcusparse-dev=12.*" "cuda-cccl=12.*" "cuda-version=12.*"
    if ($LASTEXITCODE -ne 0) {
        Write-Warning "cuda 12.* install failed ($LASTEXITCODE); continuing with chem + Chrono core check."
    }
}
$nvccFound = Get-ChildItem $cudaEnv -Recurse -Filter 'nvcc.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($nvccFound) {
    Write-Host "[sdk] nvcc found: $($nvccFound.FullName)"
    # Mirror Library/include -> include and Library/lib/x64 -> lib/x64 if conda layout
    $cIncSrc = Join-Path $cudaEnv 'Library\include'
    $cLibSrc = Join-Path $cudaEnv 'Library\lib\x64'
    $cLibSrcAlt = Join-Path $cudaEnv 'Library\lib'
    if ((Test-Path $cIncSrc) -and (-not (Test-Path (Join-Path $cudaEnv 'include\cuda_runtime.h')))) {
        New-Item -ItemType Directory -Force -Path (Join-Path $cudaEnv 'include') | Out-Null
        Copy-Item -Recurse -Force (Join-Path $cIncSrc '*') (Join-Path $cudaEnv 'include')
    }
    if ((Test-Path $cLibSrc) -and (-not (Test-Path (Join-Path $cudaEnv 'lib\x64\cudart.lib')))) {
        New-Item -ItemType Directory -Force -Path (Join-Path $cudaEnv 'lib\x64') | Out-Null
        Copy-Item -Recurse -Force (Join-Path $cLibSrc '*') (Join-Path $cudaEnv 'lib\x64')
    } elseif ((Test-Path (Join-Path $cLibSrcAlt 'cudart.lib')) -and (-not (Test-Path (Join-Path $cudaEnv 'lib\x64\cudart.lib')))) {
        New-Item -ItemType Directory -Force -Path (Join-Path $cudaEnv 'lib\x64') | Out-Null
        Copy-Item -Force (Join-Path $cLibSrcAlt 'cudart*.lib') (Join-Path $cudaEnv 'lib\x64')
    }
} else {
    Write-Warning "[sdk] nvcc.exe not present in $cudaEnv"
}

# Clean micromamba package cache to conserve disk space
& $mmExe clean -a -y | Out-Null
$freeGbAfter = [math]::Round((Get-PSDrive C).Free / 1GB, 2)
Write-Host "[sdk] C: free space after conda setup: ${freeGbAfter} GB"
Write-Host "[sdk] Inspecting Reaktoro & Cantera & CUDA outputs:"
Write-Host ("  Reaktoro.lib: " + (Test-Path (Join-Path $chemEnv 'Library\lib\Reaktoro.lib')))
Write-Host ("  Reaktoro.dll: " + (Test-Path (Join-Path $chemEnv 'Library\bin\Reaktoro.dll')))
Write-Host ("  Eigen/Core:   " + (Test-Path (Join-Path $eigenDst 'Eigen\Core')))
Write-Host ("  cudart.lib:   " + (Test-Path (Join-Path $cudaEnv 'lib\x64\cudart.lib')))
