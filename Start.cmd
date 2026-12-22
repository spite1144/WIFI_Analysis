@echo off
cd /d "%~dp0"
where py >nul 2>&1
if errorlevel 1 (
    python app.py
) else (
    py -3 app.py
)
if errorlevel 1 (
    echo Install Python 3.10 or newer from python.org and try again.
    pause
)
