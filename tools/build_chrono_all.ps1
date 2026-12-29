$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$cmake = 'C:\mingw64\bin\cmake.exe'
$ninja = Join-Path $root 'tools\ninja\ninja.exe'
$eigen = (Join-Path $root 'tools\eigen-3.4.0') -replace '\\', '/'
$chronoSrc = (Join-Path $root 'vendor\chrono') -replace '\\', '/'
$cudaRoot = (Join-Path $root 'tools\cuda-root') -replace '\\', '/'
$nvcc = (Join-Path $root 'tools\cuda-root\Library\bin\nvcc.exe') -replace '\\', '/'
$vcvars = 'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat'
$buildUnified = Join-Path $root 'build\chrono-ninja'
$buildDemOld = Join-Path $root 'build\chrono-dem'
$buildFsiOld = Join-Path $root 'build\chrono-fsi'
$runtimeDir = Join-Path $root 'build\chrono-runtime'
$chemEnv = Join-Path $root 'tools\conda-envs\reaktoro-build'
$cudaLib = Join-Path $root 'tools\cuda-root\Library\bin'

New-Item -ItemType Directory -Force -Path $buildUnified, $runtimeDir | Out-Null

# Remove empty legacy separate build dirs to avoid confusion/waste
foreach ($oldDir in @($buildDemOld, $buildFsiOld)) {
    if ((Test-Path $oldDir) -and -not (Get-ChildItem $oldDir -Recurse -File -ErrorAction SilentlyContinue | Select-Object -First 1)) {
        Remove-Item -Recurse -Force $oldDir -ErrorAction SilentlyContinue
    }
}

# Helper to run cmake + ninja inside VS 2022 vcvars64 environment at low RAM (-j 2)
function Run-MsvcBuild([string]$label, [string]$buildDir, [string[]]$cmakeArgs, [string]$targets) {
    $batPath = Join-Path $root "build\_run_$label.bat"
    $argLine = $cmakeArgs -join ' '
    $batContent = @"
@echo off
call "$vcvars"
if errorlevel 1 exit /b %errorlevel%
set "PATH=$cudaLib;C:\hermes\Workspace\Waken World\engine\tools\ninja;%PATH%"
set "CUDA_PATH=$cudaRoot"
set "CUDA_HOME=$cudaRoot"
set "CUDAToolkit_ROOT=$cudaRoot\Library"
cd /d "$buildDir"
"$cmake" -G Ninja -DCMAKE_MAKE_PROGRAM="$ninja" -DCMAKE_BUILD_TYPE=Release -DBUILD_TESTING=OFF -DBUILD_DEMOS=OFF -DEIGEN3_INCLUDE_DIR="$eigen" $argLine "$chronoSrc"
if errorlevel 1 exit /b %errorlevel%
"$ninja" -j 2 $targets
if errorlevel 1 exit /b %errorlevel%
"@
    Set-Content -Path $batPath -Value $batContent -Encoding ASCII
    Write-Host "[chrono] Building $label ($targets) at -j 2..."
    cmd.exe /c "`"$batPath`""
    $rc = $LASTEXITCODE
    Remove-Item -Force $batPath -ErrorAction SilentlyContinue
    if ($rc -ne 0) {
        throw "Chrono build '$label' failed with exit code $rc"
    }
}

$hasCore = Test-Path (Join-Path $buildUnified 'lib\Chrono_core.lib')
$hasDem = Test-Path (Join-Path $buildUnified 'lib\Chrono_dem.lib')
$hasFsi = Test-Path (Join-Path $buildUnified 'lib\Chrono_fsisph.lib')

if (-not ($hasCore -and $hasDem -and $hasFsi)) {
    $commonArgs = @(
        '-DCH_ENABLE_MODULE_FEA=ON',
        '-DCH_ENABLE_MODULE_ROBOT_MODELS=OFF',
        '-DCH_ENABLE_MODULE_IRRLICHT=OFF',
        '-DCH_ENABLE_MODULE_VSG=OFF',
        '-DCH_ENABLE_MODULE_PYTHON=OFF',
        '-DCH_ENABLE_MODULE_VEHICLE=OFF',
        '-DCH_ENABLE_MODULE_POSTPROCESS=OFF',
        '-DCH_ENABLE_MODULE_MULTICORE=OFF'
    )
    if (Test-Path $nvcc) {
        try {
            Run-MsvcBuild 'unified' $buildUnified ($commonArgs + @(
                '-DCH_ENABLE_MODULE_DEM=ON',
                '-DCH_ENABLE_MODULE_FSI=ON',
                '-DCH_ENABLE_MODULE_FSI_SPH=ON',
                "-DCMAKE_CUDA_COMPILER=`"$nvcc`"",
                '-DCMAKE_CUDA_ARCHITECTURES=86',
                '-DCHRONO_CUDA_ARCHITECTURES=86'
            )) 'Chrono_core Chrono_dem Chrono_fsi Chrono_fsisph'
        } catch {
            Write-Warning "[chrono] Unified DEM/FSI-SPH build failed: $_"
            Write-Host "[chrono] Falling back to Chrono_core only..."
            if (-not (Test-Path (Join-Path $buildUnified 'lib\Chrono_core.lib'))) {
                Run-MsvcBuild 'core_only' $buildUnified ($commonArgs + @(
                    '-DCH_ENABLE_MODULE_DEM=OFF',
                    '-DCH_ENABLE_MODULE_FSI=OFF'
                )) 'Chrono_core'
            }
        }
    } else {
        Run-MsvcBuild 'core_only' $buildUnified ($commonArgs + @(
            '-DCH_ENABLE_MODULE_DEM=OFF',
            '-DCH_ENABLE_MODULE_FSI=OFF'
        )) 'Chrono_core'
    }
} else {
    Write-Host "[chrono] Unified Chrono_core, Chrono_dem, and Chrono_fsisph already built."
}

# Collect all runtime DLLs into build/chrono-runtime/ (auto-staged by stage-core.mjs!)
Write-Host "[chrono] Collecting runtime DLLs -> $runtimeDir"
# Copy Reaktoro & direct runtime deps from conda env first so Chrono's own yaml-cpp.dll stays consistent with Chrono_core.dll
$cBin = Join-Path $chemEnv 'Library\bin'
if (Test-Path $cBin) {
    Get-ChildItem $cBin -Filter '*.dll' -ErrorAction SilentlyContinue | Where-Object {
        $_.Name -match '^(Reaktoro|cantera|yaml-cpp|fmt|spdlog|hdf5|zlib|szip|aec|libbz2|liblzma|zstd|sundials|openblas|libblas|liblapack|libopenblas|phreeqc4rkt|libgcc|libstdc|libwinpthread|libgomp|tbb|chemicalfun|thermofun|optima|autodiff|libcurl|libcrypto|libssl|libssh2|psl-5|comerr64|gssapi64|k5sprt64|krb5_64|libexpat|iconv|intl-8|icudt79|icuuc79)'
    } | ForEach-Object {
        Copy-Item -Force $_.FullName (Join-Path $runtimeDir $_.Name)
    }
}
foreach ($dir in @(
    (Join-Path $buildUnified 'bin'),
    (Join-Path $root 'build\cantera-install\lib'),
    (Join-Path $cudaRoot 'Library\bin')
)) {
    if (Test-Path $dir) {
        Get-ChildItem $dir -Filter '*.dll' -ErrorAction SilentlyContinue | ForEach-Object {
            if ($_.Name -notmatch 'nvvm|ptx|python|cublas|cusparse|nvrtc|nvJitLink') {
                Copy-Item -Force $_.FullName (Join-Path $runtimeDir $_.Name)
            }
        }
    }
}

Write-Host "[chrono] Summary:"
Write-Host ("  Chrono_core.lib:   " + (Test-Path (Join-Path $buildUnified 'lib\Chrono_core.lib')))
Write-Host ("  Chrono_dem.lib:    " + (Test-Path (Join-Path $buildUnified 'lib\Chrono_dem.lib')))
Write-Host ("  Chrono_fsi.lib:    " + (Test-Path (Join-Path $buildUnified 'lib\Chrono_fsi.lib')))
Write-Host ("  Chrono_fsisph.lib: " + (Test-Path (Join-Path $buildUnified 'lib\Chrono_fsisph.lib')))
Write-Host ("  DLL count staged:  " + (Get-ChildItem $runtimeDir -Filter '*.dll').Count)
$freeGb = [math]::Round((Get-PSDrive C).Free / 1GB, 2)
Write-Host "[chrono] C: free space: ${freeGb} GB"
