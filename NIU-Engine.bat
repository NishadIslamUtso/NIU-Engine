@echo off
setlocal
set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"
set "PATH=%ROOT%\godot-editor\bin;%ROOT%\build\chrono-runtime;%PATH%"
start "" "%ROOT%\tools\godot\Godot_v4.4.1-stable_win64.exe" -e --path "%ROOT%\godot-editor" scenes/Main.tscn --maximized
endlocal
