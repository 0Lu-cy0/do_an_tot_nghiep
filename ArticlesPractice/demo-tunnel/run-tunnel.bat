@echo off
chcp 65001 >nul
REM ============================================================
REM run-tunnel.bat - Cua so chay Cloudflare Quick Tunnel.
REM Duoc start-demo.bat mo trong cua so rieng; DONG cua so nay
REM la tat tunnel (link demo cong khai se ngung hoat dong,
REM cac container Docker van chay - tat han bang stop-demo.bat).
REM Tham so %1: cong frontend tren may host (mac dinh 8080).
REM Log ghi de moi lan chay de start-demo.bat trich xuat dung
REM URL cua lan chay nay (URL quick tunnel doi moi lan).
REM ============================================================
title ArticlesPractice Tunnel - DONG CUA SO NAY DE TAT TUNNEL
cd /d "%~dp0"
if not exist "logs" mkdir "logs"
set "CFPORT=%~1"
if "%CFPORT%"=="" set "CFPORT=8080"
> "logs\cloudflared.log" echo === Tunnel khoi dong: %DATE% %TIME% - dich dich: http://localhost:%CFPORT% ===
echo Dang mo Cloudflare Tunnel toi http://localhost:%CFPORT% ...
echo URL cong khai se hien o cua so start-demo.bat va file demo-url.txt.
echo Giu cua so nay mo trong suot buoi demo.
"%~dp0tools\cloudflared.exe" tunnel --url "http://localhost:%CFPORT%" >> "logs\cloudflared.log" 2>&1
echo.
echo Tunnel da dung. Nhan phim bat ky de dong cua so.
pause >nul
