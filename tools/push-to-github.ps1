param(
    [string]$RepoUrl = "https://github.com/huchialun9-ctrl/-1.git",
    [string]$Token = ""
)

# If token provided, use it in URL
if ($Token) {
    $RepoUrl = "https://huchialun9-ctrl:$Token@github.com/huchialun9-ctrl/-1.git"
}

$RootDir = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $RootDir

Write-Host "=== Pushing to GitHub ===" -ForegroundColor Cyan
Write-Host "Repo: $RepoUrl" -ForegroundColor Gray

# Check if git is available
if (-not (Get-Command "git" -ErrorAction SilentlyContinue)) {
    Write-Host "ERROR: Git is not installed. Install from https://git-scm.com/" -ForegroundColor Red
    exit 1
}

# Initialize repo if needed
if (-not (Test-Path ".git")) {
    Write-Host "Initializing git repository..." -ForegroundColor Yellow
    git init
}

# Add all files
Write-Host "Staging all files..." -ForegroundColor Yellow
git add -A

# Commit
Write-Host "Committing..." -ForegroundColor Yellow
git commit -m "Multi-user rotation anti-stuck crash-recovery"

# Add remote if not exists
$remotes = git remote
if ($remotes -notcontains "origin") {
    Write-Host "Adding remote origin..." -ForegroundColor Yellow
    git remote add origin $RepoUrl
} else {
    Write-Host "Updating remote origin..." -ForegroundColor Yellow
    git remote set-url origin $RepoUrl
}

# Push
Write-Host "Pushing to GitHub..." -ForegroundColor Yellow
git push -u origin master --force

if ($LASTEXITCODE -eq 0) {
    Write-Host "=== Push completed! ===" -ForegroundColor Green
} else {
    Write-Host "=== Push failed. Check the error above. ===" -ForegroundColor Red
}
