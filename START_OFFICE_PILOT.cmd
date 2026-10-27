@echo off
setlocal
cd /d "%~dp0"
echo ========================================
echo  SUHAIL - LOCAL OFFICE PILOT (NO DEPLOY)
echo ========================================
where node >nul 2>&1
if errorlevel 1 (
 echo Node.js 22 or newer not found.
 exit /b 1
)
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 ? 0 : 1)"
if errorlevel 1 (
 echo Node.js 22 or newer required.
 exit /b 1
)
where python >nul 2>&1
if errorlevel 1 (
 echo Python not found. Install Python 3.10 or newer.
 exit /b 1
)
python -c "import sys,docx,openpyxl,fitz;sys.exit(0 if sys.version_info >= (3,10) else 1)"
if errorlevel 1 (
 echo Missing Python packages or old Python version.
 echo Run: python -m pip install -r requirements-studio.txt
 exit /b 1
)
if not defined SUHAIL_STUDIO_DATA (
 set "SUHAIL_STUDIO_DATA=%LOCALAPPDATA%\AqsaSuhail\OfficeStudio"
)
echo.
echo Local private document history: %SUHAIL_STUDIO_DATA%
echo Studio runs only at http://127.0.0.1 on THIS computer.
echo It does not print, submit tenders or deploy Cloudflare.
echo Use the 'office readiness' button and TEST files first.
echo.
node bot\local-studio\server.mjs
if errorlevel 1 (
 echo Studio exited with an error. No success assumed.
 exit /b 1
)
