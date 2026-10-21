@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"
title ArticlesPractice Demo - Tat demo

echo ============================================================
echo   Tat demo ArticlesPractice
echo ============================================================
echo.

REM ---------- 1) Tat Cloudflare Tunnel ----------
REM Theo tieu de cua so truoc, du phong tat theo ten tien trinh
REM (taskkill /IM se tat MOI tien trinh cloudflared tren may - voi
REM may demo ca nhan dieu nay la chap nhan duoc va chac chan nhat).
taskkill /FI "WINDOWTITLE eq ArticlesPractice Tunnel*" /F >nul 2>&1
taskkill /IM cloudflared.exe /F >nul 2>&1
echo [1/2] Da tat Cloudflare Tunnel (neu dang chay).

REM ---------- 2) Tat cac container, GIU volume du lieu ----------
REM Gia tri gia chi de Compose doc file cau hinh ma khong bao thieu
REM bien (truong hop file .env da bi xoa) - lenh down khong dung
REM den cac gia tri nay.
set "PG_PASSWORD=stopdemo"
set "MINIO_ACCESS_KEY=stopdemo"
set "MINIO_SECRET_KEY=stopdemo"
docker compose down
if errorlevel 1 (
  echo [CANH BAO] docker compose down bao loi - kiem tra Docker Desktop con mo khong.
) else (
  echo [2/2] Da tat cac container.
)

echo.
echo Du lieu (database + file audio) van con nguyen trong Docker volume:
echo chay lai start-demo.bat la dung tiep, URL tunnel se la URL MOI.
echo Muon xoa sach du lieu de lam lai tu dau, chay: docker compose down -v
echo.
pause
