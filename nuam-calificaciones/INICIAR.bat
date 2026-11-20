@echo off
rem Doble clic: crea la configuracion si falta, levanta todo en Docker y abre el navegador.
chcp 65001 >nul
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0nuam.ps1" iniciar
echo.
pause
