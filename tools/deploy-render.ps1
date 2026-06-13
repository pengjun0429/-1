param(
    [string]$Message = "deploy: $((Get-Date -Format 'yyyy-MM-dd HH:mm'))"
)

Write-Host "=======================================" -ForegroundColor Cyan
Write-Host "  Render 部署工具"
Write-Host "=======================================" -ForegroundColor Cyan
Write-Host ""

# Check if we're in the right directory
if (-not (Test-Path ".\server\src\index.js")) {
    Write-Host "❌ 請在專案根目錄執行 (delta-automation\)" -ForegroundColor Red
    exit 1
}

Write-Host "步驟 1: Git 提交..." -ForegroundColor Yellow
git add -A
git commit -m $Message
if ($?) {
    Write-Host "✅ 提交成功" -ForegroundColor Green
} else {
    Write-Host "⚠️  沒有新的變更需要提交" -ForegroundColor Yellow
}

Write-Host ""
Write-Host "步驟 2: 推送到 GitHub..." -ForegroundColor Yellow
git push
if ($?) {
    Write-Host "✅ 推送成功" -ForegroundColor Green
} else {
    Write-Host "❌ 推送失敗，請檢查 git remote" -ForegroundColor Red
    exit 1
}

Write-Host ""
Write-Host "步驟 3: Redeploy Render..." -ForegroundColor Yellow
Write-Host ""
Write-Host "請到 Render Dashboard 手動部署：" -ForegroundColor Cyan
Write-Host "  1. 開啟 https://dashboard.render.com" -ForegroundColor Gray
Write-Host "  2. 找到你的 Web Service" -ForegroundColor Gray
Write-Host "  3. 點擊 Manual Deploy → Deploy latest commit" -ForegroundColor Gray
Write-Host ""
Write-Host "或者設定 Auto-Deploy (推薦)：" -ForegroundColor Cyan
Write-Host "  Render Dashboard → 你的 Service → Settings → Auto-Deploy → Yes" -ForegroundColor Gray
Write-Host "  以後只要 git push 就會自動部署" -ForegroundColor Gray
Write-Host ""
Write-Host "====== 部署完成後測試 ======" -ForegroundColor Cyan
Write-Host "Web UI:  https://1-zpq8.onrender.com/api/web/" -ForegroundColor Gray
Write-Host "Health:  https://1-zpq8.onrender.com/api/health" -ForegroundColor Gray
Write-Host "Agent:   set SERVER_URL=wss://1-zpq8.onrender.com WS_PATH=/ws" -ForegroundColor Gray
