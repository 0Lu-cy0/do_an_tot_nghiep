@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"
title ArticlesPractice Demo - Dang khoi dong

echo ============================================================
echo   ArticlesPractice - DEMO CONG KHAI QUA CLOUDFLARE TUNNEL
echo ============================================================
echo.

REM ---------- Chuan bi thu muc phu ----------
if not exist "tools" mkdir "tools"
if not exist "logs" mkdir "logs"

REM ---------- 1) Kiem tra Docker ----------
docker info >nul 2>&1
if errorlevel 1 (
  echo [LOI] Docker chua chay. Hay mo Docker Desktop, cho bieu tuong ca voi
  echo       dung yen han roi chay lai file nay.
  goto thatbai
)
docker compose version >nul 2>&1
if errorlevel 1 (
  echo [LOI] Khong thay Docker Compose v2. Hay cap nhat Docker Desktop ban moi.
  goto thatbai
)
echo [1/7] Docker da san sang.

REM ---------- 2) Tai cloudflared neu chua co ----------
REM URL tai ban windows-amd64 moi nhat tu GitHub releases chinh thuc
REM cua cloudflare/cloudflared (ghep tu 2 manh cho de doc log).
set "CF_DL=https://github.com/cloudflare/cloudflared/releases/latest"
set "CF_DL=%CF_DL%/download/cloudflared-windows-amd64.exe"
if not exist "tools\cloudflared.exe" (
  echo [2/7] Dang tai cloudflared.exe tu GitHub chinh thuc...
  curl -L --fail -o "tools\cloudflared.exe" "%CF_DL%"
  if errorlevel 1 (
    echo       curl that bai - thu lai bang PowerShell...
    powershell -NoProfile -Command "Invoke-WebRequest -Uri '%CF_DL%' -OutFile 'tools\cloudflared.exe'"
  )
  if not exist "tools\cloudflared.exe" (
    echo [LOI] Khong tai duoc cloudflared.exe. Kiem tra ket noi mang roi chay lai,
    echo       hoac tai tay file cloudflared-windows-amd64.exe tu trang
    echo       GitHub cua cloudflare/cloudflared va dat vao thu muc tools\.
    goto thatbai
  )
)
"tools\cloudflared.exe" --version >nul 2>&1
if errorlevel 1 (
  echo [LOI] File tools\cloudflared.exe khong chay duoc (tai loi/hong file).
  echo       Hay xoa file do roi chay lai de tai ban moi.
  goto thatbai
)
echo [2/7] cloudflared da san sang.

REM ---------- 3) File .env + bi mat tu sinh ----------
if not exist ".env" (
  echo [3/7] Chua co .env - sinh file moi voi bi mat ngau nhien...
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0gen-env.ps1"
  if not exist ".env" (
    echo [LOI] Khong tao duoc file .env.
    goto thatbai
  )
) else (
  echo [3/7] Da co .env - giu nguyen bi mat hien tai.
)

REM Doc cac bien can dung tu .env (bo qua dong ghi chu #...)
for /f "usebackq eol=# tokens=1,2 delims==" %%a in (".env") do set "%%a=%%b"
if "%FRONTEND_PORT%"=="" set "FRONTEND_PORT=8080"
if "%PG_USER%"=="" set "PG_USER=postgres"
if "%PG_DATABASE%"=="" set "PG_DATABASE=articles_practice"

REM ---------- 4) Dung va chay toan bo stack ----------
echo [4/7] Dang build va khoi dong 4 service (lan dau se lau: tai image + build)...
docker compose up -d --build
if errorlevel 1 (
  echo [LOI] docker compose up that bai. Xem chi tiet bang lenh: docker compose logs
  goto thatbai
)

REM ---------- 5) Cho backend khoe qua cong public ----------
echo [5/7] Dang cho he thong san sang tai http://localhost:%FRONTEND_PORT%/health ...
set /a TRIES=0
:wait_health
curl -s -o nul -w "%%{http_code}" "http://localhost:%FRONTEND_PORT%/health" > "%TEMP%\ap_health.txt" 2>nul
set /p HCODE=<"%TEMP%\ap_health.txt"
if "%HCODE%"=="200" goto health_ok
set /a TRIES+=1
if %TRIES% GEQ 40 goto health_fail
timeout /t 5 /nobreak >nul
goto wait_health
:health_fail
echo [LOI] He thong chua san sang sau khoang 3 phut.
echo       Kiem tra: docker compose ps   va   docker compose logs backend
goto thatbai
:health_ok
echo       He thong da san sang.

REM ---------- 6) Nap tu dien + chen bai demo mau ----------
echo [6/7] Nap du lieu tu dien (7.606 tu - loader tu bo qua phan da co)...
docker compose exec -T backend python3 scripts/load-dictionary.py
if errorlevel 1 echo [CANH BAO] Loader bao loi - tra tu co the thieu du lieu. Xem: docker compose logs backend

set "ARTICLE_COUNT="
for /f %%c in ('docker compose exec -T postgres psql -U %PG_USER% -d %PG_DATABASE% -t -A -c "SELECT count(*) FROM practice_articles;"') do set "ARTICLE_COUNT=%%c"
if "%ARTICLE_COUNT%"=="0" (
  echo       Chua co bai nao - chen bai demo mau "Hoc tieng Anh moi ngay"...
  docker compose cp ".\seed-demo.mjs" backend:/tmp/seed-demo.mjs
  docker compose exec -T backend node /tmp/seed-demo.mjs
  if errorlevel 1 echo [CANH BAO] Seed bai demo loi - app van chay, danh sach bai se trong.
) else (
  echo       Da co %ARTICLE_COUNT% bai - bo qua buoc seed bai demo.
)
echo [6/7] Du lieu da san sang.

REM ---------- 7) Mo Cloudflare Tunnel ----------
echo [7/7] Mo Cloudflare Tunnel (cua so rieng)...
if exist "demo-url.txt" del "demo-url.txt"
start "ArticlesPractice Tunnel" "%~dp0run-tunnel.bat" %FRONTEND_PORT%

set /a TRIES=0
:wait_url
set "DEMO_URL="
powershell -NoProfile -Command "$log='%~dp0logs\cloudflared.log'; if (Test-Path $log) { try { $fs=[IO.File]::Open($log,'Open','Read','ReadWrite'); $sr=New-Object IO.StreamReader($fs); $t=$sr.ReadToEnd(); $sr.Close(); $m=[regex]::Matches($t,'https://[a-z0-9-]+\.trycloudflare\.com'); if ($m.Count -gt 0) { [IO.File]::WriteAllText('%~dp0demo-url.txt', $m[$m.Count-1].Value) } } catch { } }"
if exist "demo-url.txt" set /p DEMO_URL=<"demo-url.txt"
if not "%DEMO_URL%"=="" goto url_ok
set /a TRIES+=1
if %TRIES% GEQ 30 goto url_fail
timeout /t 2 /nobreak >nul
goto wait_url
:url_fail
echo [CANH BAO] Chua trich xuat duoc URL tunnel sau 60 giay.
echo       Xem file logs\cloudflared.log, tim dong chua trycloudflare.com.
goto ketthuc
:url_ok
> "demo-url.txt" echo %DEMO_URL%
>>"demo-url.txt" echo Bai demo mau: %DEMO_URL%/practice/123e4567-e89b-42d3-a456-426614174000
echo.
echo ============================================================
echo   LINK DEMO CONG KHAI - gui cho nguoi can xem demo:
echo.
echo   %DEMO_URL%
echo.
echo   Link cung da ghi vao file demo-url.txt canh script nay.
echo   LUY Y: link DOI moi lan khoi dong lai tunnel; ai co link cung
echo   vao duoc app trong luc demo dang chay - tat demo khi dung xong
echo   bang stop-demo.bat.
echo ============================================================

:ketthuc
echo.
echo Nhan phim bat ky de dong cua so nay (demo van chay nen;
echo muon tat han hay chay stop-demo.bat).
pause >nul
exit /b 0

:thatbai
echo.
echo Khoi dong THAT BAI - xem thong bao loi o tren.
pause >nul
exit /b 1
