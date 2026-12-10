@echo off
cd /d "%~dp0agent-ui"
set "NEXT_TELEMETRY_DISABLED=1"
powershell.exe -NoProfile -Command "if (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue) { exit 1 }"
if errorlevel 1 (
  echo Ya hay un servidor usando el puerto 3000.
  echo Abre http://localhost:3000 o cierra la otra ventana antes de iniciar este acceso.
  echo Utiliza solamente pnpm dev o este acceso, uno a la vez.
  pause
  exit /b 0
)
if exist .next\BUILD_ID (
  node node_modules\next\dist\bin\next start --hostname localhost --port 3000
) else (
  node node_modules\next\dist\bin\next dev --hostname localhost --port 3000
)
pause
