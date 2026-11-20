@echo off
rem Detiene el sistema (los datos de la base se conservan).
chcp 65001 >nul
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0nuam.ps1" detener
echo.
pause
