@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
 echo Node.js 22 or newer is required.
 pause
 exit /b 1
)
where python >nul 2>&1
if errorlevel 1 (
 echo Python 3 is required with python-docx, openpyxl, and PyMuPDF.
 pause
 exit /b 1
)
python -c "import sys, docx, openpyxl, fitz; assert sys.version_info >= (3, 10)" >nul 2>&1
if errorlevel 1 (
 echo Python 3.10+ and the tender studio dependencies are required.
 echo Run: python -m pip install -r requirements-studio.txt
 pause
 exit /b 1
)
echo SUHAIL LOCAL TENDER STUDIO
node bot\local-studio\server.mjs
if errorlevel 1 (
 echo Studio failed to start. Review prerequisites.
 pause
 exit /b 1
)
