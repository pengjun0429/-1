param(
    [string]$Message = "deploy: $((Get-Date -Format 'yyyy-MM-dd HH:mm'))",
    [string]$RenderServiceId = "",
    [string]$RenderApiKey = ""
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

if ($RenderServiceId -and $RenderApiKey) {
    Write-Host "  透過 Render API 發起部署..." -ForegroundColor Gray
    try {
        $headers = @{
            "Authorization" = "Bearer $RenderApiKey"
            "Content-Type"  = "application/json"
        }
        $body = @{ clearCache = "do_not_clear" } | ConvertTo-Json
        $url = "https://api.render.com/v1/services/$RenderServiceId/deploys"
        $response = Invoke-RestMethod -Uri $url -Method Post -Headers $headers -Body $body
        Write-Host "  ✅ Render 部署已觸發！" -ForegroundColor Green
        Write-Host "  部署 ID: $($response.id)" -ForegroundColor Gray
        Write-Host "  狀態: $($response.status)" -ForegroundColor Gray
    } catch {
        Write-Host "  ⚠️  API 部署失敗：$_" -ForegroundColor Yellow
        Write-Host "  請手動部署：" -ForegroundColor Cyan
        goto ManualDeploy
    }
} else {
    goto ManualDeploy
}
return

:ManualDeploy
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
Write-Host "====== 環境變數設定（Render Dashboard → Env Vars）======" -ForegroundColor Cyan
Write-Host "  JWT_SECRET=<隨機字串,至少32字元>" -ForegroundColor Gray
Write-Host "  API_TOKEN=<隨機字串,至少16字元>" -ForegroundColor Gray
Write-Host "  INVITE_CODE=<你的邀請碼,預設 DELTA_INVITE_2026>" -ForegroundColor Gray
Write-Host "  MAX_INSTANCES=1" -ForegroundColor Gray
Write-Host "  NODE_VERSION=18.x" -ForegroundColor Gray
Write-Host ""

Write-Host "====== 部署完成後測試 ======" -ForegroundColor Cyan
Write-Host "  Health:  https://你的服務網域/api/health" -ForegroundColor Gray
Write-Host "  Agent:   set SERVER_URL=wss://你的服務網域 WS_PATH=/ws" -ForegroundColor Gray
Write-Host "  Agent 也要設定 API_TOKEN（與伺服器相同）" -ForegroundColor Gray
