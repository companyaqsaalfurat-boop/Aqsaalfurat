@echo off
rem Harith laptop (tender factory) for Suhail: install libraries, create the device key, start at logon
chcp 65001 >nul
cd /d "%~dp0factory"
python -m pip install --user --quiet --disable-pip-version-check python-docx openpyxl python-pptx pypdf reportlab pillow pywin32 lxml
python factory_agent.py setup %*
if errorlevel 1 goto end
start "" pythonw factory_agent.py run
:end
pause
