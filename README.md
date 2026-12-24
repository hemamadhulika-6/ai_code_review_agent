# Multi-Agent Code Review

> **Human Review Required — Auto-Merge Disabled.**  
> This application is strictly **advisory only**. It has no approve or merge endpoints, buttons, or automation.

A full-stack code review assistant that analyzes git diffs using three parallel review agents (`security`, `performance`, `quality`) plus local Python static analysis (`bandit` and `ruff`), then consolidates and prioritizes findings into a single risk-scored review.

---

## Features

- **Static Analysis (Python):** Runs **Bandit** and **Ruff** safely (`shell=False`, temp directory, AST parse check) on parseable Python files in the diff. Partial/unparseable Python hunks are skipped cleanly without failing the review.
- **Multi-Provider LLM Support:**
  - `fake` (default offline mode — deterministic rules, no API key required)
  - `openai` (OpenAI-compatible `/chat/completions`)
  - `groq` (OpenAI-compatible `/chat/completions`)
  - `ollama` (local OpenAI-compatible server)
  - `gemini` (Google Gemini REST API, key sent via `x-goog-api-key` header)
  - `anthropic` (Anthropic Messages API, key sent via `x-api-key` header)
- **Model Discovery Script:** `scripts/list_models.py` lists models for each configured provider without printing API keys.
- **FastAPI + SQLite API:** Diff JSON submission, `.diff`/`.patch` upload, review history list/search/filter, review detail, raw Markdown report, review deletion, finding status updates (`open` / `resolved` / `false_positive`) with automatic **risk score recalculation**, and dashboard stats.
- **Safe GitHub URL Review:** Accepts **only** `https://github.com` pull request, commit, or compare URLs; contacts **only** `https://api.github.com/repos/...`; refuses redirects (`follow_redirects=False`); enforces a 1 MB size limit.
- **React + Vite + Tailwind Frontend:** Dashboard, Review Page (with status toggles & live risk score updates), Diff Viewer, Diff Tester (paste or upload), and GitHub URL Page. All diff and model text is rendered strictly as plain text (no `dangerouslySetInnerHTML`).
- **Chrome / Edge Manifest V3 Extension:** Reviews the active GitHub PR tab through the backend with plain-text DOM rendering (`textContent`).
- **Pre-Commit Hook & GitHub Action:** Advisory local pre-commit hook (`hooks/pre-commit`) and GitHub Actions workflow (`.github/workflows/advisory-review.yml`) that posts or updates a **single** advisory PR comment.
- **One-Command Docker Compose:** Starts both backend (`:8000`) and frontend (`:5173`) with persistent SQLite storage.

---

## Quick Start (Docker Compose — One Command)

```powershell
Copy-Item .env.example .env   # Optional; defaults to fake mode
docker compose up --build
```

- Frontend Dashboard: `http://localhost:5173`
- Backend API & Swagger docs: `http://localhost:8000/docs`
- Health check: `http://localhost:8000/health`

To stop:

```powershell
docker compose down
```

---

## Local Development (Windows / PowerShell)

### 1. Backend

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m pytest -v
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

### 2. Frontend

```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. Vite proxies `/api` and `/health` to `http://127.0.0.1:8000`.

### 3. PowerShell Helper

```powershell
.\tasks.ps1 test
.\tasks.ps1 lint
.\tasks.ps1 ext-test
.\tasks.ps1 ci-sample
.\tasks.ps1 build
```

---

## Configuration (`.env`)

Copy `.env.example` to `.env`. API keys are **never** hardcoded, logged, or placed in URLs.

| Variable | Default | Purpose |
| --- | --- | --- |
| `LLM_PROVIDER` | `fake` | `fake`, `openai`, `groq`, `ollama`, `gemini`, or `anthropic` |
| `LLM_MODEL` | *(provider default)* | Model identifier |
| `LLM_API_KEY` | *(empty)* | Shared key (or use `OPENAI_API_KEY`, `GROQ_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`) |
| `LLM_BASE_URL` | *(empty)* | Optional base URL override |
| `REVIEW_API_KEY` | *(empty)* | Optional `X-API-Key` protection for `/api/v1/*` |
| `GITHUB_TOKEN` | *(empty)* | Optional token for higher `api.github.com` rate limits |
| `DB_PATH` | `reviews.db` | SQLite database file path |
| `MAX_DIFF_CHARS` | `60000` | Diff truncation limit sent to LLM agents |

List models available to each configured provider:

```powershell
.\.venv\Scripts\python.exe scripts/list_models.py
.\.venv\Scripts\python.exe scripts/list_models.py --provider gemini
```

---

## API Overview

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/health` | Health, active provider, analyzer availability, governance banner |
| `POST` | `/api/v1/review/diff` | Review raw unified diff JSON `{ diff, title? }` |
| `POST` | `/api/v1/review/upload` | Upload `.diff`/`.patch`/`.txt` file |
| `POST` | `/api/v1/review/github` | Fetch & review `https://github.com` PR, commit, or compare URL |
| `GET` | `/api/v1/reviews` | List reviews (`limit`, `offset`, `source`, `min_risk`, `search`) |
| `GET` | `/api/v1/reviews/{id}` | Full review detail |
| `GET` | `/api/v1/reviews/{id}/markdown` | Raw advisory Markdown report |
| `DELETE` | `/api/v1/reviews/{id}` | Delete a review from local history |
| `PATCH` | `/api/v1/reviews/{id}/findings/{finding_id}` | Set status (`open`, `resolved`, `false_positive`) and recalculate risk score |
| `GET` | `/api/v1/stats` | Aggregated counts by severity, status, agent, source, and risk trend |

---

## Browser Extension (Chrome / Edge MV3)

1. Open `chrome://extensions` or `edge://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the `extension/` folder.
4. Open any `https://github.com/<owner>/<repo>/pull/<number>` page, click the extension icon, and run **Review Open Pull Request**.

Run extension unit tests:

```powershell
node --test extension/tests/extension.test.mjs
```

---

## Git Pre-Commit Hook & GitHub Action

Install the advisory pre-commit hook:

```powershell
.\hooks\install-hooks.ps1
```

By default the hook prints warnings without blocking commits. Set `$env:MACR_BLOCK_ON_SCORE = "70"` to exit non-zero above a chosen risk score.

CLI/CI usage:

```powershell
.\.venv\Scripts\python.exe scripts/ci_review.py --diff-file fixtures/sample_vulnerable.diff --output review.md
```

The GitHub Action in `.github/workflows/advisory-review.yml` runs on `pull_request` events and creates or updates **one** comment marked `<!-- multi-agent-code-review -->`.

---

## Security & Governance Guardrails

- No `approve` or `merge` endpoints, UI controls, or automation.
- Every review enforces `requires_human_approval: true`.
- `Human Review Required — Auto-Merge Disabled` is shown in the UI banner, extension popup, API responses, Markdown reports, and pre-commit hook.
- All diff text and LLM output is rendered as plain text (React text nodes / DOM `textContent`) and HTML/fence-escaped in Markdown.
- GitHub URL review restricts input to `https://github.com`, calls only `https://api.github.com/repos/...`, and refuses redirects.
- API keys stay in `.env` / environment only; Gemini uses `x-goog-api-key` header instead of query parameters.
