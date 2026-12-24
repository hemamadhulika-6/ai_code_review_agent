@echo off
title Multi-Agent Code Review
echo Starting Multi-Agent Code Review (Human Review Required - Auto-Merge Disabled)
echo.

cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
  echo [ERROR] .venv not found. Run: python -m venv .venv ^&^& .venv\Scripts\python.exe -m pip install -r requirements.txt
  pause
  exit /b 1
)

if not exist "frontend\node_modules" (
  echo Installing frontend dependencies...
  pushd frontend
  call npm install
  popd
)

start "MACR Backend (Port 8000)" cmd /k "cd /d "%~dp0" && .venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000"
start "MACR Frontend (Port 5173)" cmd /k "cd /d "%~dp0frontend" && npm run dev -- --host 127.0.0.1 --port 5173"

timeout /t 3 /nobreak >nul
start "" "http://127.0.0.1:5173/"

echo.
echo Both servers started in separate windows!
echo   Frontend: http://127.0.0.1:5173/
echo   Backend:  http://127.0.0.1:8000/docs
echo.
echo Close those two terminal windows when you want to stop the app.
echo You can safely close Antigravity now.
