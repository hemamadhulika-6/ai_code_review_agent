# AI-Powered Multi-Agent Automated Code Review Assistant

> **HUMAN REVIEW REQUIRED — AUTO-MERGE DISABLED.**  
> Strictly **advisory only**. Never approves, rejects, or merges code.

A full-stack multi-agent code review system combining parallel `security`, `performance`, and `quality` LLM agents with local Python static analysis (`bandit` and `ruff`), SQLAlchemy 2 + SQLite persistence, a React + Vite + Tailwind dashboard, a Manifest V3 Chrome/Edge extension, a pre-commit hook, a GitHub Action, and hardened Docker Compose deployment.

---

## Architecture

- **Backend (`app/`):** FastAPI, Pydantic v2, **SQLAlchemy 2** (`ReviewRow`, `FindingRow`), SQLite, HTTPX, Unidiff, Bandit, Ruff.
  - Providers: `gemini` (default live model: `gemini-3.5-flash`), `openai`, `groq`, `ollama`, `anthropic`, and `fake` (deterministic offline tests).
  - Risk score formula: `100 * (1 - ∏(1 - w * confidence/100))` with weights `Critical=0.60`, `High=0.35`, `Medium=0.12`, `Low=0.03`. **Static-only results are capped at 30.**
  - GitHub URL review accepts only `https://github.com` PR, commit, compare, repository, and branch/tree URLs; contacts only `https://api.github.com/repos/...`; refuses redirects (`follow_redirects=False`). Repo/branch URLs review the **latest commit only**.
- **Frontend (`frontend/`):** React 19, Vite, Tailwind CSS v4, React Router, TanStack Query, Recharts, Lucide.
  - Pages: Dashboard (KPIs, Recharts severity donut, repository filter, Load More pagination), Manual Submit (paste, upload `.diff`/`.patch`/`.txt`, sample diff, metadata, stage indicator, cancel), GitHub Submit (`new`/`unchanged`/`updated`, scope notice, force re-review), Review Details (risk gauge, consolidated & per-agent tabs, search/filters, diff viewer highlights, copy Markdown, Resolve/False Positive/Reopen), Not Found page.
  - All diff and model text is rendered strictly as plain text.
- **Browser Extension (`extension/`, MV3 `v2.1.0`):** Injects an **AI Review** button and Shadow DOM results panel on GitHub PR, commit, and compare pages; toolbar risk score badge; options page with connection test & optional auto-review (off by default); popup with backend health & last review summary.
- **Integrations:** Pre-commit hook (`hooks/pre-commit`, `scripts/ci_review.py` with offline & API modes, `--min-severity`, `--strict`, fails open by default), GitHub Action (`.github/workflows/advisory-review.yml` posting/updating one comment, annotations, and step summary).
- **Hardened Docker Compose (`docker-compose.yml`):** Backend `:8000` + unprivileged Nginx frontend `:8080` proxying `/api` and `/health`, persistent `review_data` volume, health checks, non-root users, `read_only: true` + `tmpfs`, `cap_drop: [ALL]`, `no-new-privileges:true`, CPU/memory limits.

---

## Quick Start (Windows / PowerShell)

### Local (One Double-Click)
Double-click `run.bat` (starts backend on `:8000` and frontend on `:5173`, runs independently of Antigravity).

### Manual Setup
```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env  # defaults to fake mode; add Gemini/OpenAI/Groq/Anthropic key for live AI

# Terminal 1 (Backend)
.\tasks.ps1 backend

# Terminal 2 (Frontend)
cd frontend; npm install; npm run dev
```

### Hardened Docker Compose
```powershell
docker compose up --build
```
- Frontend (Nginx): `http://localhost:8080`
- Backend API / Docs: `http://localhost:8000/docs`

---

## API Endpoints

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/` | App info, version, docs URL, mandatory banner |
| `GET` | `/health` / `/api/v1/health` | Health, provider, analyzer availability |
| `POST` | `/api/v1/review/diff` | Review unified diff JSON with optional `repo`, `pr_number`, `commit_sha`, `title` |
| `POST` | `/api/v1/review/upload` | Upload `.diff`/`.patch`/`.txt` with optional metadata form fields |
| `POST` | `/api/v1/review/github-url` (alias `/github`) | Review GitHub PR, commit, compare, repo, or branch/tree URL (`force_re_review`, returns `new`/`unchanged`/`updated`) |
| `GET` | `/api/v1/reviews` | Paginated list (`limit`, `offset`, `repo`, `source`, `min_risk`, `search`) |
| `GET` | `/api/v1/reviews/{id}` | Full review detail |
| `GET` | `/api/v1/reviews/{id}/diff` | Raw unified diff (`text/plain`) |
| `GET` | `/api/v1/reviews/{id}/markdown` | Raw advisory Markdown report |
| `PATCH` | `/api/v1/findings/{id}/status` | Update status (`open`, `resolved`, `false_positive`) and recalculate risk score |
| `PATCH` | `/api/v1/reviews/{review_id}/findings/{finding_id}` | Alternate nested finding status update |
| `DELETE` | `/api/v1/reviews/{id}` | Delete review from history |
| `GET` | `/api/v1/stats` | Aggregated stats, `critical_open`, severity counts, `repositories`, trend |

Optional auth: set `REVIEW_API_KEY` in `.env` and send `X-API-Key`.

---

## Running Tests

```powershell
# Backend (Pytest + Ruff)
.\.venv\Scripts\python.exe -m pytest -q
.\.venv\Scripts\python.exe -m ruff check app tests scripts

# Frontend (Vitest + React Testing Library + MSW)
cd frontend; npm test; npm run build

# Chrome/Edge Extension (Node test runner)
node --test extension/tests/extension.test.mjs

# Package Chrome Web Store zip
.\.venv\Scripts\python.exe scripts/package_extension.py

# Pre-commit / CI smoke test (offline or --api-url)
.\.venv\Scripts\python.exe scripts/ci_review.py --diff-file fixtures/sample_vulnerable.diff --annotations --min-severity High
```

See [REQUIREMENTS.md](REQUIREMENTS.md) for the full requirement traceability matrix, [DEPLOY_RENDER.md](DEPLOY_RENDER.md) for Render deployment costs, and [CHROME_WEB_STORE.md](CHROME_WEB_STORE.md) for store submission steps.
