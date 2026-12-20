@echo off
rem Avvia FDStats-Upload.ps1 (stessa cartella) e lascia la finestra aperta.
rem Uso: doppio clic. Per attivare l'invio automatico: Avvia-FDStats-Upload.cmd -Install
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0FDStats-Upload.ps1" -Task %*
echo.
pause
