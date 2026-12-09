@echo off
rem Codeville Server: the backend as an app of its own. Run "server status", "server config" or "server token".
cd /d "%~dp0"
if exist python\python.exe (set PY=python\python.exe) else if exist .venv\Scripts\python.exe (set PY=.venv\Scripts\python.exe) else (set PY=python)
%PY% serve.py %*
