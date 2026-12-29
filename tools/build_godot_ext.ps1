# Build niu-godot (Rust GDExtension DLL) with native C++/CUDA solvers and stage into godot-editor/bin/.
$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$manifestPath = Join-Path $repoRoot 'niu-godot\Cargo.toml'
$binDir = Join-Path $repoRoot 'godot-editor\bin'
$rtDir = Join-Path $repoRoot 'build\chrono-runtime'
$chronoLibDir = Join-Path $repoRoot 'build\chrono-ninja\lib'
$vcvars = 'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat'

if (-not (Test-Path $vcvars)) {
    throw "VS 2022 vcvars64.bat not found at $vcvars"
}

$features = @('chem')
if (Test-Path (Join-Path $chronoLibDir 'Chrono_core.lib')) { $features += 'chrono' }
if (Test-Path (Join-Path $chronoLibDir 'Chrono_dem.lib')) { $features += 'dem' }
if (Test-Path (Join-Path $chronoLibDir 'Chrono_fsisph.lib')) { $features += 'sph' }
$featArg = $features -join ','

Write-Host "[niu-godot] Building release GDExtension (--features $featArg)..."
$batPath = Join-Path $repoRoot 'build\_build_niu_godot.bat'
New-Item -ItemType Directory -Force -Path (Join-Path $repoRoot 'build'), $binDir | Out-Null

$batContent = @"
@echo off
call "$vcvars"
if errorlevel 1 exit /b %errorlevel%
set "PATH=$rtDir;%PATH%"
cargo build --release --target x86_64-pc-windows-msvc --manifest-path "$manifestPath" --features $featArg
exit /b %ERRORLEVEL%
"@
Set-Content -Path $batPath -Value $batContent -Encoding ASCII
cmd.exe /c "`"$batPath`""
$rc = $LASTEXITCODE
Remove-Item -Force $batPath -ErrorAction SilentlyContinue
if ($rc -ne 0) { exit $rc }

$srcDll = Join-Path $repoRoot 'target\x86_64-pc-windows-msvc\release\niu_godot.dll'
if (-not (Test-Path $srcDll)) {
    throw "Expected DLL not found: $srcDll"
}
Copy-Item -Force $srcDll (Join-Path $binDir 'niu_godot.dll')
Write-Host "[niu-godot] Staged niu_godot.dll -> $binDir"

if (Test-Path $rtDir) {
    $copied = 0
    Get-ChildItem $rtDir -Filter '*.dll' | Where-Object {
        $_.Name -notmatch '^(cublas|cusparse|nvrtc|nvJitLink)'
    } | ForEach-Object {
        Copy-Item -Force $_.FullName (Join-Path $binDir $_.Name)
        $copied++
    }
    Write-Host "[niu-godot] Staged $copied lean native runtime DLLs -> $binDir"
}

$totalMb = [math]::Round(((Get-ChildItem $binDir -Filter '*.dll' | Measure-Object Length -Sum).Sum) / 1MB, 1)
Write-Host "[niu-godot] Total godot-editor/bin size: $totalMb MB"
