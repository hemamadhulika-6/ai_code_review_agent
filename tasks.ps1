# Multi-Agent Code Review — PowerShell task runner
# Human Review Required — Auto-Merge Disabled.
param(
    [Parameter(Position = 0)]
    [ValidateSet("test", "lint", "backend", "frontend", "build", "ext-test", "ci-sample", "docker-up", "docker-down")]
    [string]$Task = "test"
)

$ErrorActionPreference = "Stop"
$Py = if (Test-Path ".venv\Scripts\python.exe") { ".venv\Scripts\python.exe" } else { "python" }

switch ($Task) {
    "test"        { & $Py -m pytest -v }
    "lint"        { & $Py -m ruff check app tests scripts }
    "backend"     { & $Py -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload }
    "frontend"    { Push-Location frontend; try { npm run dev } finally { Pop-Location } }
    "build"       { Push-Location frontend; try { npm run build } finally { Pop-Location } }
    "ext-test"    { node --test extension/tests/extension.test.mjs }
    "ci-sample"   { & $Py scripts/ci_review.py --diff-file fixtures/sample_vulnerable.diff --title "Sample diff" }
    "docker-up"   { docker compose up --build }
    "docker-down" { docker compose down }
}
