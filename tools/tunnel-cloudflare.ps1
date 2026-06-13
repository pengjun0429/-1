param(
    [string]$Port = "3721",
    [string]$LocalUrl = "http://localhost:$Port"
)

Write-Host "=======================================" -ForegroundColor Cyan
Write-Host "  Cloudflare Tunnel - 本機對外公開"
Write-Host "=======================================" -ForegroundColor Cyan
Write-Host ""

# Check if cloudflared is installed
$cf = Get-Command "cloudflared" -ErrorAction SilentlyContinue
if (-not $cf) {
    Write-Host "❌ 尚未安裝 cloudflared" -ForegroundColor Red
    Write-Host ""
    Write-Host "安裝方式：" -ForegroundColor Yellow
    Write-Host "  1. 下載 Windows 版：" -ForegroundColor Gray
    Write-Host "     https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/" -ForegroundColor Gray
    Write-Host ""
    Write-Host "  2. 或使用 winget 安裝：" -ForegroundColor Gray
    Write-Host '     winget install --id Cloudflare.cloudflared' -ForegroundColor Gray
    Write-Host ""
    Write-Host "  3. 安裝後重開此腳本" -ForegroundColor Gray
    pause
    exit 1
}

Write-Host "🚀 啟動 Tunnel 到 ${LocalUrl} ..." -ForegroundColor Cyan
Write-Host ""
Write-Host "Tunnel 啟動後會產生一個 https://xxx.trycloudflare.com 網址" -ForegroundColor Yellow
Write-Host "其他用戶可以透過該網址連到你的本機伺服器" -ForegroundColor Yellow
Write-Host ""
Write-Host "⚠️  保持此視窗開啟，關閉即中斷連線" -ForegroundColor Red
Write-Host ""
Write-Host "啟動中..." -ForegroundColor Gray
Write-Host ""

# Check if server is running
$conn = Test-NetConnection -ComputerName localhost -Port $Port -WarningAction SilentlyContinue -InformationLevel Quiet
if (-not $conn) {
    Write-Host "⚠️  本機伺服器 (port $Port) 似乎未啟動" -ForegroundColor Yellow
    Write-Host "   請先啟動伺服器： cd ..\server && npm start" -ForegroundColor Gray
    Write-Host "   然後再執行此腳本" -ForegroundColor Gray
    Write-Host ""
    $continue = Read-Host "仍要繼續？(y/N)"
    if ($continue -ne 'y') { exit }
}

# Start tunnel
Write-Host "Cloudflare Tunnel 輸出：" -ForegroundColor Cyan
Write-Host "----------------------------------------" -ForegroundColor Gray
& cloudflared tunnel --url $LocalUrl

Write-Host ""
Write-Host "Tunnel 已關閉" -ForegroundColor Red
pause
