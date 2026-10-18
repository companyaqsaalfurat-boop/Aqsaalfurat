@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
    echo Creating Python virtual environment...
    py -3 -m venv .venv
    if errorlevel 1 (echo Python 3.11 or newer is required. & pause & exit /b 1)
)
call ".venv\Scripts\activate.bat"
python -m pip install -r requirements.txt
if errorlevel 1 (echo Install failed. & pause & exit /b 1)
echo =========================================================
echo AQSA NEXUS LOCAL: http://127.0.0.1:8787
echo After first run: read data\first_run_password.txt
echo =========================================================
python run.py
pause
