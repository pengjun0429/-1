param(
    [string]$ServerUrl = "",
    [string]$AccountName = "",
    [string]$ApiToken = ""
)

Write-Host "=======================================" -ForegroundColor Cyan
Write-Host "  三角洲行動 - 憑證擷取工具"
Write-Host "=======================================" -ForegroundColor Cyan
Write-Host ""

# 自動找 Delta Force token 檔案
$searchPaths = @(
    "$env:APPDATA\DeltaForce",
    "$env:LOCALAPPDATA\DeltaForce",
    "$env:APPDATA\Garena",
    "$env:LOCALAPPDATA\Garena",
    "$env:USERPROFILE\Documents\DeltaForce",
    "$env:PROGRAMDATA\DeltaForce",
    "$env:LOCALAPPDATA\Programs\Garena"
)

$found = $null
foreach ($base in $searchPaths) {
    if (Test-Path $base) {
        $files = Get-ChildItem -Path $base -Recurse -File -ErrorAction SilentlyContinue |
            Where-Object { $_.Length -gt 0 -and $_.Length -lt 1MB } |
            Sort-Object LastWriteTime -Descending
        foreach ($f in $files) {
            $ext = $f.Extension.ToLower()
            if ($ext -in '.dat', '.token', '.json', '.cfg', '.bin') {
                $found = $f
                break
            }
        }
    }
    if ($found) { break }
}

if (-not $found) {
    Write-Host "❌ 找不到 Delta Force 登入憑證檔案" -ForegroundColor Red
    Write-Host ""
    Write-Host "請先手動登入 Delta Force 遊戲一次，再執行此工具" -ForegroundColor Yellow
    Write-Host ""
    Write-Host "手動指定檔案路徑：" -ForegroundColor Gray
    Write-Host "  .\capture-credential.ps1 -ManualPath 'C:\xxx\token.dat'" -ForegroundColor Gray
    pause
    exit 1
}

$filePath = $found.FullName
$relPath = $filePath -replace [regex]::Escape($env:APPDATA), '%APPDATA%'
$relPath = $relPath -replace [regex]::Escape($env:LOCALAPPDATA), '%LOCALAPPDATA%'
$blob = [Convert]::ToBase64String([System.IO.File]::ReadAllBytes($filePath))
$fileSize = (Get-Item $filePath).Length

Write-Host "✅ 找到憑證檔案: $relPath ($fileSize bytes)" -ForegroundColor Green
Write-Host ""

# 如果給了伺服器資訊，直接上傳
if ($ServerUrl -and $AccountName -and $ApiToken) {
    Write-Host "📤 正在上傳至伺服器 ${ServerUrl}..." -ForegroundColor Cyan

    # 先用角色名查帳號
    try {
        $headers = @{ "Authorization" = "Bearer $ApiToken"; "Content-Type" = "application/json" }
        $listUri = "${ServerUrl}/api/accounts"
        $accounts = Invoke-RestMethod -Uri $listUri -Headers $headers -Method Get -ErrorAction Stop
        $match = $accounts.accounts | Where-Object { $_.in_game_name -eq $AccountName }

        if (-not $match) {
            Write-Host "⚠️  找不到帳號 '$AccountName'，先建立..." -ForegroundColor Yellow
            $newAccount = Invoke-RestMethod -Uri $listUri -Headers $headers -Method Post -Body (@{ in_game_name = $AccountName } | ConvertTo-Json) -ErrorAction Stop
            $accountId = $newAccount.account_id
            Write-Host "✅ 已建立帳號 $AccountName" -ForegroundColor Green
        } else {
            $accountId = $match.account_id
            Write-Host "✅ 找到帳號 $AccountName (ID: $($accountId.Substring(0,8)))" -ForegroundColor Green
        }

        # 上傳憑證
        $credBody = @{
            storage_type    = "FILE"
            target_path     = $relPath
            credential_blob = $blob
        } | ConvertTo-Json

        $credUri = "${ServerUrl}/api/accounts/${accountId}/credential"
        Invoke-RestMethod -Uri $credUri -Headers $headers -Method Put -Body $credBody -ErrorAction Stop
        Write-Host "✅ 憑證已上傳至伺服器！" -ForegroundColor Green
        Write-Host "   現在可以透過 Web UI 使用此帳號了" -ForegroundColor Cyan
    }
    catch {
        Write-Host "❌ 上傳失敗: $($_.Exception.Message)" -ForegroundColor Red
        Write-Host ""
        Write-Host "以下為 Base64 憑證內容，可手動貼上 Web UI：" -ForegroundColor Yellow
        Write-Host $blob
    }
}
else {
    # 沒給伺服器資訊，只輸出憑證內容（讓使用者手動貼上）
    Write-Host "直接將以下 Base64 貼到 Web UI → 帳號庫 → 管理 → 憑證內容" -ForegroundColor Yellow
    Write-Host ""
    Write-Host "目標路徑: $relPath" -ForegroundColor Gray
    Write-Host "儲存類型: FILE" -ForegroundColor Gray
    Write-Host ""
    Write-Host "===== 以下為 Base64 憑證，複製整段 =====" -ForegroundColor Cyan
    Write-Host $blob
    Write-Host "===== 以上為 Base64 憑證 =====" -ForegroundColor Cyan
}

Write-Host ""
Write-Host "用法：" -ForegroundColor Gray
Write-Host "  直接執行（手動貼上）：        .\capture-credential.ps1" -ForegroundColor Gray
Write-Host "  自動上傳到伺服器：            .\capture-credential.ps1 -ServerUrl https://1-zpq8.onrender.com -AccountName 我的角色 -ApiToken YOUR_TOKEN" -ForegroundColor Gray
pause
