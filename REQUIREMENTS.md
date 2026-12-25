# REQUIREMENTS.md — Requirement Traceability Matrix

> **`PROJECT.md` status:** `PROJECT.md` is present in the workspace, **but is empty (0 bytes)**. Therefore section 6 of `PROJECT.md` could not be cross-checked line-by-line until content is placed in it. All rows below reflect the full specification from the user's prompts and actual executed checks.

| ID | Area | Requirement | Status | Exact Proof / Command |
| --- | --- | --- | --- | --- |
| S-1 | Safety | Never approve, reject, or merge; `requires_human_approval` always `True` | done | `tests/test_app.py::test_root_health_and_governance` + Playwright |
| S-2 | Safety | Permanent non-dismissible banner `HUMAN REVIEW REQUIRED — AUTO-MERGE DISABLED` | done | `pytest`, `vitest`, `node --test`, Playwright E2E |
| S-3 | Safety | Never hardcode or log keys; plain text diff/model rendering | done | `git grep` secret scan (0 matches) + `node --test` plain-text check |
| S-4 | Safety | Treat diff content as untrusted; ignore instructions inside it | done | `app/agents.py` `<DIFF>` framing |
| B-1 | Backend | FastAPI, Pydantic v2, **SQLAlchemy 2.1.10**, SQLite, HTTPX, Unidiff | done | `pytest` (27 passed) + Docker live run |
| B-2 | Backend | Endpoints: `/`, `/api/v1/health`, `/review/diff`, `/review/upload`, `/review/github-url`, `/reviews`, `/reviews/{id}`, `/reviews/{id}/diff`, `/findings/{id}/status`, `/stats` | done | `pytest` (27 passed) |
| B-3 | Backend | Optional API key via `REVIEW_API_KEY` | done | `tests/test_app.py::test_invalid_diff_and_auth` |
| B-4 | Backend | Normalized reviews & findings tables incl. `repo`, `pr_number`, `commit_sha`, `line_end` | done | `app/db.py` (`ReviewRow`, `FindingRow`) |
| B-5 | Backend | Providers: Gemini, OpenAI, Groq, Ollama, Anthropic, fake | partial (Gemini live verified; Groq returned HTTP 401; Ollama offline; OpenAI/Anthropic NOT VERIFIED live) | See Step 5 live results below |
| B-6 | Backend | Skip generated, vendored, minified, lock, binary, deleted, docs files | done | `app/core.py::parse_diff` + `pytest` |
| A-1 | Analysis | Security, Performance, Quality agents + Bandit + Ruff in parallel | done (`PROJECT.md` §6 empty — NOT VERIFIED against §6) | `app/agents.py` + live Gemini run |
| A-2 | Analysis | Coordinator validation, dedup, severities, confidence 0–100 + boost, Markdown | done | `app/core.py` + live `ci_review.py` |
| A-3 | Analysis | Risk formula `100 * (1 - prod(1 - w * conf/100))`; **static-only capped at 30** | done | Unit test **and** live Groq fallback (`partial=True, static_only=True, score=30`) |
| A-4 | Analysis | Partial failure returns other results and marks review partial | done | Unit test **and** live Groq fallback |
| G-1 | GitHub | PR, commit, compare, repo, and branch/tree URLs (latest commit only) | done | `pytest` + live PR test (`octocat/Hello-World#1`) |
| G-2 | GitHub | `new`, `unchanged`, `updated` + `force_re_review` | done | `tests/test_app.py::test_github_url_new_unchanged_updated_and_force` |
| G-3 | GitHub | Only `https://github.com`, only `api.github.com`, `follow_redirects=False` | done | `pytest` allowlist & 302 refusal |
| F-1 | Frontend | Dashboard (KPIs, Recharts donut, history, repo filter, Load More) | done | `vitest` + Playwright E2E |
| F-2 | Frontend | Manual Submit (paste, upload, sample, metadata, stage indicator, cancel) | done | Playwright E2E |
| F-3 | Frontend | GitHub Submit (URL, status, scope notice, force re-review) | done | `vitest` + Playwright E2E |
| F-4 | Frontend | Review Details (banner, gauge, consolidated & per-agent, filters, search, diff viewer, copy MD, Resolve/FP/Reopen) | done | `vitest` + Playwright E2E |
| F-5 | Frontend | Not Found page with link to Dashboard | done | `vitest` + Playwright E2E |
| F-6 | Frontend | TanStack Query + Recharts | done | `frontend/package.json` + `vitest` + `vite build` |
| I-1 | Extension | MV3 `v2.1.0` button + Shadow DOM panel on PR, commit, compare pages | done (Chrome UI sideload NOT VERIFIED) | `node --test` (5 passed) |
| I-2 | Extension | Settings: API URL, dashboard URL, API key, connection test, optional auto-review (off by default) | done | `extension/options.*` + `node --test` |
| I-3 | Extension | Popup: backend health + last review summary | done | `extension/popup.*` + `node --test` |
| I-4 | Hook | Staged changes, API & offline modes, severity threshold, strict mode, MD, fails open | done | Verified in **Git Bash** (`FAILOPEN_RC=0`, `STRICT_RC=1`, `REAL_COMMIT_RC=0`) |
| I-5 | Action | PR comment (single), annotations, step summary; advisory only | done (live PR run NOT VERIFIED — waiting for push approval) | `ci_review.py --annotations --step-summary` |
| D-1 | Docker | Backend `:8000`, Nginx `:8080`, `review_data` volume, health checks, non-root, read-only fs, `cap_drop: [ALL]`, `no-new-privileges`, resource limits, restart persistence | done | Verified live (`docker ps`, `id`, `touch /should-fail`, `docker inspect`, `docker compose restart backend` → `AFTER_RESTART_OK=True`) |
| T-1 | Tests | Pytest (27), Ruff (0 errors), `node --test` (5), Vitest/RTL/MSW (4), Playwright E2E (1 passed) | done | All executed and passed |
| T-2 | Tests | Real GitHub Action run on a PR | not verified | Waiting for user approval to push commits |

## Live Provider Test Summary (Step 5)
- **`gemini` (`gemini-3.5-flash`):** **VERIFIED LIVE** (list_models exit 0, full review `risk=90`, `AGENT_ERRORS: none`).
- **`fake`:** **VERIFIED** (`pytest`, `ci_review.py`, Git Bash pre-commit hook).
- **`groq`:** **HTTP 401** on `https://api.groq.com/openai/v1/models` and chat completions (Groq keys normally begin with `gsk_...`; graceful fallback confirmed `partial=True, static_only=True, score=30`).
- **`ollama`:** **NOT VERIFIED** (`ConnectError: [WinError 10061]` — not running locally).
- **`openai`:** **NOT VERIFIED** (no key set).
- **`anthropic`:** **NOT VERIFIED** (no key set).
