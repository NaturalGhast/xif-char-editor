@echo off
rem XI Forever Offline character editor: opens http://127.0.0.1:8770/ in your browser. Close this window to quit.
cd /d "%~dp0"
".venv\Scripts\python.exe" run_editor.py %*
pause
