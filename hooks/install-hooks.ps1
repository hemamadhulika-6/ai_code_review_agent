# Install the advisory Git pre-commit hook into .git/hooks/pre-commit (Windows PowerShell).
# Human Review Required — Auto-Merge Disabled.

$ErrorActionPreference = "Stop"

if (-not (Test-Path ".git")) {
    Write-Error "Not a git repository (missing .git folder). Run 'git init' first."
    exit 1
}

$hooksDir = Join-Path ".git" "hooks"
New-Item -ItemType Directory -Force -Path $hooksDir | Out-Null
$dest = Join-Path $hooksDir "pre-commit"
Copy-Item -Path "hooks/pre-commit" -Destination $dest -Force
Write-Host "Installed advisory pre-commit hook to $dest"
Write-Host "Set `$env:MACR_BLOCK_ON_SCORE=70 if you want commits blocked above that risk score."
