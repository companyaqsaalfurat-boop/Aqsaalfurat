@echo off
rem Edit company letters on this laptop (local Suhail page, no office laptop)
chcp 65001 >nul
python "%~dp0factory\doc_edit_local.py" %*
