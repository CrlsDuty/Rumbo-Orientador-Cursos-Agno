@echo off
cd /d "%~dp0"
powershell.exe -NoProfile -Command "if (Get-NetTCPConnection -LocalPort 7777 -State Listen -ErrorAction SilentlyContinue) { exit 1 }"
if errorlevel 1 (
  echo Ya hay un servidor usando el puerto 7777.
  echo Si es el orientador, puedes entrar directamente a http://localhost:3000.
  pause
  exit /b 0
)
".venv\Scripts\python.exe" agente.py
pause
