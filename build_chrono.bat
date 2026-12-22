@echo off
setlocal
call "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat"
if errorlevel 1 exit /b %errorlevel%
cd /d "C:\hermes\Workspace\Waken World\engine\build\chrono-ninja"
cmake -G Ninja -DCMAKE_BUILD_TYPE=Release -DCHRONO_BUILD_DEM=OFF -DCHRONO_BUILD_FSI=OFF -DCHRONO_BUILD_MP=OFF -DCHRONO_BUILD_PARALLEL=OFF -DCHRONO_BUILD_PYTHON=OFF -DCHRONO_BUILD_VEHICLE=OFF -DCHRONO_BUILD_IRR_LICHT=OFF -DCHRONO_BUILD_POSTPROCESS=OFF "..\..\vendor\chrono"
if errorlevel 1 exit /b %errorlevel%
ninja