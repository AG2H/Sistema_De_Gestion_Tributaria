@echo off
rem Borra los datos de demostracion y vuelve a levantar todo desde cero.
chcp 65001 >nul
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0nuam.ps1" limpio
echo.
pause
