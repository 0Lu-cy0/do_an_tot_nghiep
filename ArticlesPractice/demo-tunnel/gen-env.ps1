# ============================================================
# gen-env.ps1 — Sinh file .env cho bộ demo-tunnel từ .env.example
# Được start-demo.bat gọi ở lần chạy đầu tiên (khi chưa có .env).
# Việc làm:
#   - Thay 4 token __GENERATED_...__ bằng bí mật ngẫu nhiên đủ mạnh,
#     sinh bằng RNG mật mã của Windows (RandomNumberGenerator):
#       JWT_SECRET        : 64 ký tự hex (server yêu cầu >= 32 ký tự)
#       PG_PASSWORD       : 32 ký tự hex
#       MINIO_ACCESS_KEY  : 20 ký tự chữ+số
#       MINIO_SECRET_KEY  : 40 ký tự chữ+số
#   - GROQ_API_KEY giữ nguyên placeholder (chỉ chủ dự án mới có key
#     thật — xem ghi chú trong .env.example).
#   - KHÔNG in bất kỳ giá trị bí mật nào ra màn hình/log.
#   - Nếu .env đã tồn tại: không làm gì cả (không ghi đè bí mật cũ).
# ============================================================

$ErrorActionPreference = 'Stop'

$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$envPath = Join-Path $dir '.env'
$examplePath = Join-Path $dir '.env.example'

if (Test-Path $envPath) {
    Write-Host '[demo] File .env da ton tai - giu nguyen, khong sinh lai bi mat.'
    exit 0
}
if (-not (Test-Path $examplePath)) {
    Write-Host '[demo] LOI: khong tim thay .env.example canh gen-env.ps1.'
    exit 1
}

function New-Hex([int]$byteCount) {
    $bytes = New-Object byte[] $byteCount
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return (($bytes | ForEach-Object { $_.ToString('x2') }) -join '')
}

function New-Alnum([int]$length) {
    $chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.ToCharArray()
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $sb = New-Object System.Text.StringBuilder
    try {
        while ($sb.Length -lt $length) {
            $b = New-Object byte[] 1
            $rng.GetBytes($b)
            # 248 = 62 * 4 — loại byte >= 248 để tránh lệch phân phối modulo
            if ($b[0] -lt 248) { [void]$sb.Append($chars[$b[0] % 62]) }
        }
    } finally { $rng.Dispose() }
    return $sb.ToString()
}

$content = [IO.File]::ReadAllText($examplePath, [Text.Encoding]::UTF8)
$content = $content.Replace('__GENERATED_JWT_SECRET__', (New-Hex 32))
$content = $content.Replace('__GENERATED_PG_PASSWORD__', (New-Hex 16))
$content = $content.Replace('__GENERATED_MINIO_ACCESS_KEY__', (New-Alnum 20))
$content = $content.Replace('__GENERATED_MINIO_SECRET_KEY__', (New-Alnum 40))

if ($content -match '__GENERATED_') {
    Write-Host '[demo] LOI: con token chua duoc thay the - huy bo viec tao .env.'
    exit 1
}

# Ghi UTF-8 KHÔNG BOM để Docker Compose đọc biến đầu file không bị lỗi.
[IO.File]::WriteAllText($envPath, $content, (New-Object System.Text.UTF8Encoding($false)))

Write-Host '[demo] Da tao file .env voi bi mat ngau nhien tu sinh: PG_PASSWORD, JWT_SECRET, MINIO_ACCESS_KEY, MINIO_SECRET_KEY.'
Write-Host '[demo] LUY Y: GROQ_API_KEY van la placeholder - tinh nang tao bai tu video/file/URL chua chay duoc.'
Write-Host '[demo] Muon bat: sua dong GROQ_API_KEY trong file .env bang key that (console.groq.com/keys) roi chay lai start-demo.bat.'
