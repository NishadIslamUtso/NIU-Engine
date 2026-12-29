@echo off
setlocal
set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"
set "PATH=%ROOT%\shell\resources\core;%ROOT%\build\chrono-runtime;%PATH%"
if exist "%ROOT%\shell\dist\win-unpacked\NIU Engine.exe" (
  start "" "%ROOT%\shell\dist\win-unpacked\NIU Engine.exe"
) else (
  pushd "%ROOT%\shell"
  start "" npm start
  popd
)
endlocal
