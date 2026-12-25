from __future__ import annotations

import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app import agents
from app.core import BANNER, Finding, Review, compute_risk, parse_diff, render_markdown
from app.github import (
    GitHubFetchError,
    GitHubUrlError,
    fetch_github_diff,
    parse_github_url,
)
from app.main import app
from app.static_analysis import run_static_analysis_sync

SAMPLE_DIFF = Path("fixtures/sample_vulnerable.diff").read_text(encoding="utf-8")
PARTIAL_DIFF = Path("fixtures/partial_invalid.diff").read_text(encoding="utf-8")


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("DB_PATH", str(tmp_path / "reviews.db"))
    monkeypatch.setenv("LLM_PROVIDER", "fake")
    monkeypatch.delenv("REVIEW_API_KEY", raising=False)
    monkeypatch.delenv("GITHUB_TOKEN", raising=False)
    with TestClient(app) as c:
        yield c


def test_root_health_and_governance(client):
    root = client.get("/")
    assert root.status_code == 200
    assert root.json()["banner"] == "HUMAN REVIEW REQUIRED — AUTO-MERGE DISABLED"
    assert root.json()["requires_human_approval"] is True

    for path in ("/health", "/api/v1/health"):
        r = client.get(path)
        assert r.status_code == 200
        body = r.json()
        assert body["status"] == "ok"
        assert body["llm_provider"] == "fake"
        assert body["requires_human_approval"] is True
        assert body["banner"] == BANNER
        assert "bandit" in body["static_analyzers"]
        assert "ruff" in body["static_analyzers"]

    with pytest.raises(ValueError):
        Review(
            review_id="x",
            overall_risk_score=0,
            summary="",
            findings=[],
            raw_agent_outputs={},
            markdown_report="",
            requires_human_approval=False,  # type: ignore[arg-type]
        )

    forbidden = [
        p
        for p in app.openapi()["paths"]
        if any(word in p.lower() for word in ("approve", "reject", "merge"))
    ]
    assert forbidden == []


def test_review_roundtrip_diff_endpoint_and_metadata(client):
    r = client.post(
        "/api/v1/review/diff",
        json={
            "diff": SAMPLE_DIFF,
            "title": "Sample DB diff",
            "repo": "acme/demo",
            "pr_number": 7,
            "commit_sha": "abc1234",
        },
    )
    assert r.status_code == 201
    body = r.json()
    assert body["requires_human_approval"] is True
    assert body["banner"] == BANNER
    assert body["repo"] == "acme/demo"
    assert body["pr_number"] == 7
    assert body["commit_sha"] == "abc1234"
    lines = {f["line_start"] for f in body["findings"]}
    assert {2, 4, 5}.issubset(lines)
    assert all(f["line_end"] >= f["line_start"] for f in body["findings"])
    assert body["overall_risk_score"] > 0

    fetched = client.get(f"/api/v1/reviews/{body['review_id']}")
    assert fetched.status_code == 200
    assert fetched.json() == body

    raw_diff = client.get(f"/api/v1/reviews/{body['review_id']}/diff")
    assert raw_diff.status_code == 200
    assert "pickle.loads" in raw_diff.text

    md = client.get(f"/api/v1/reviews/{body['review_id']}/markdown")
    assert md.status_code == 200
    assert BANNER in md.text

    # Repository filter works.
    filtered = client.get("/api/v1/reviews?repo=acme/demo")
    assert filtered.status_code == 200
    assert filtered.json()["total"] == 1


def test_static_only_risk_score_capped_at_30():
    static_findings = [
        Finding(
            agent="bandit",
            file_path="a.py",
            line_start=1,
            severity="Critical",
            confidence=95,
            title="Critical static issue",
            explanation="desc",
            suggested_fix="fix",
        ),
        Finding(
            agent="ruff",
            file_path="a.py",
            line_start=2,
            severity="High",
            confidence=95,
            title="High static issue",
            explanation="desc",
            suggested_fix="fix",
        ),
    ]
    assert compute_risk(static_findings) == 30
    assert compute_risk(static_findings, static_only=True) == 30

    llm_findings = [
        f.model_copy(update={"agent": "security"}) for f in static_findings
    ]
    assert compute_risk(llm_findings) > 30


def test_static_analysis_skips_partial_python(client):
    parsed = parse_diff(PARTIAL_DIFF)
    assert parsed.python_candidates == {}
    assert any(
        s.path == "service.py" and "partial_python" in s.reason for s in parsed.skipped
    )

    findings, meta = run_static_analysis_sync({"broken.py": ("def oops(:\n    pass\n", True)})
    assert findings == []
    assert meta["bandit"]["skipped"][0]["reason"] == "does_not_parse_as_python"
    assert meta["ruff"]["skipped"][0]["reason"] == "does_not_parse_as_python"

    r = client.post("/api/v1/review/diff", json={"diff": PARTIAL_DIFF})
    assert r.status_code == 201
    assert any(f["line_start"] == 51 for f in r.json()["findings"])


def test_upload_status_direct_patch_stats_and_delete(client):
    up = client.post(
        "/api/v1/review/upload",
        files={"file": ("change.diff", SAMPLE_DIFF.encode("utf-8"), "text/plain")},
        data={"repo": "org/repo-a", "pr_number": "12"},
    )
    assert up.status_code == 201
    review = up.json()
    rid = review["review_id"]
    assert review["repo"] == "org/repo-a"
    assert review["pr_number"] == 12
    assert review["source"] == "upload"

    # Resolve all findings via PATCH /api/v1/findings/{id}/status directly.
    current = review
    for idx, f in enumerate(review["findings"]):
        status = "resolved" if idx % 2 == 0 else "false_positive"
        resp = client.patch(
            f"/api/v1/findings/{f['id']}/status",
            json={"status": status},
        )
        assert resp.status_code == 200
        current = resp.json()
    assert current["overall_risk_score"] == 0

    # Reopen first finding via nested route.
    first_id = review["findings"][0]["id"]
    reopened = client.patch(
        f"/api/v1/reviews/{rid}/findings/{first_id}", json={"status": "open"}
    )
    assert reopened.status_code == 200
    assert reopened.json()["overall_risk_score"] > 0

    stats = client.get("/api/v1/stats").json()
    assert stats["total_reviews"] == 1
    assert stats["open_findings"] == 1
    assert "org/repo-a" in stats["repositories"]
    assert "critical_open" in stats
    assert stats["requires_human_approval"] is True

    assert client.delete(f"/api/v1/reviews/{rid}").status_code == 200
    assert client.get(f"/api/v1/reviews/{rid}").status_code == 404


def test_partial_agent_failure_marks_review_partial(client, monkeypatch):
    async def boom(agent: str, rendered: str, client=None):
        if agent == "performance":
            raise agents.LLMError("timeout")
        return agents._run_fake_agent(agent, rendered)

    monkeypatch.setattr(agents, "ask_agent", boom)
    r = client.post("/api/v1/review/diff", json={"diff": SAMPLE_DIFF})
    assert r.status_code == 201
    body = r.json()
    assert body["is_partial"] is True
    assert "partial" in body["summary"].lower()
    assert body["raw_agent_outputs"]["performance"]["error"] == "timeout"
    assert len(body["findings"]) > 0


def test_invalid_diff_and_auth(client, monkeypatch):
    assert client.post("/api/v1/review/diff", json={"diff": "junk"}).status_code == 400
    monkeypatch.setenv("REVIEW_API_KEY", "secret-test-key")
    assert client.post("/api/v1/review/diff", json={"diff": SAMPLE_DIFF}).status_code == 401
    ok = client.post(
        "/api/v1/review/diff",
        json={"diff": SAMPLE_DIFF},
        headers={"X-API-Key": "secret-test-key"},
    )
    assert ok.status_code == 201


@pytest.mark.parametrize(
    "url,expected_kind,expected_api",
    [
        (
            "https://github.com/octocat/hello-world/pull/42",
            "pull",
            "https://api.github.com/repos/octocat/hello-world/pulls/42",
        ),
        (
            "https://github.com/octocat/hello-world/commit/abcdef1234567",
            "commit",
            "https://api.github.com/repos/octocat/hello-world/commits/abcdef1234567",
        ),
        (
            "https://github.com/octocat/hello-world/compare/main...feature/login",
            "compare",
            "https://api.github.com/repos/octocat/hello-world/compare/main...feature/login",
        ),
        (
            "https://github.com/octocat/hello-world",
            "repo",
            "https://api.github.com/repos/octocat/hello-world/commits/HEAD",
        ),
        (
            "https://github.com/octocat/hello-world/tree/main",
            "branch",
            "https://api.github.com/repos/octocat/hello-world/commits/main",
        ),
    ],
)
def test_github_url_allowlist_valid(url, expected_kind, expected_api):
    target = parse_github_url(url)
    assert target.kind == expected_kind
    assert target.api_url == expected_api
    if expected_kind in ("repo", "branch"):
        assert "latest commit only" in target.review_scope


@pytest.mark.parametrize(
    "bad_url",
    [
        "http://github.com/octocat/hello-world/pull/1",
        "https://api.github.com/repos/octocat/hello-world/pulls/1",
        "https://github.com.evil.com/octocat/hello-world/pull/1",
        "https://evil.com/octocat/hello-world/pull/1",
        "https://user:pass@github.com/octocat/hello-world/pull/1",
        "https://github.com:8443/octocat/hello-world/pull/1",
        "https://github.com/octocat/hello-world/issues/1",
        "https://github.com/octocat/hello-world/compare/main..evil",
        "https://github.com/../etc/pull/1",
        "https://127.0.0.1/octocat/hello-world/pull/1",
    ],
)
def test_github_url_allowlist_rejects(bad_url):
    with pytest.raises(GitHubUrlError):
        parse_github_url(bad_url)


@pytest.mark.anyio
async def test_github_fetch_refuses_redirects():
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "api.github.com"
        return httpx.Response(302, headers={"Location": "https://evil.example/diff"})

    async with httpx.AsyncClient(
        transport=httpx.MockTransport(handler), follow_redirects=False
    ) as http_client:
        with pytest.raises(GitHubFetchError, match="Redirects"):
            await fetch_github_diff(
                "https://github.com/octocat/hello-world/pull/1", client=http_client
            )


def test_github_url_new_unchanged_updated_and_force(client, monkeypatch):
    state = {"diff": SAMPLE_DIFF}

    async def fake_fetch(url: str):
        target = parse_github_url(url)
        return state["diff"], target

    monkeypatch.setattr("app.main.fetch_github_diff", fake_fetch)

    url = "https://github.com/octocat/hello-world/pull/99"
    first = client.post("/api/v1/review/github-url", json={"url": url}).json()
    assert first["review_status"] == "new"
    assert first["repo"] == "octocat/hello-world"
    assert first["pr_number"] == 99

    second = client.post("/api/v1/review/github-url", json={"url": url}).json()
    assert second["review_status"] == "unchanged"
    assert second["review_id"] == first["review_id"]

    forced = client.post(
        "/api/v1/review/github-url", json={"url": url, "force_re_review": True}
    ).json()
    assert forced["review_status"] == "updated"
    assert forced["review_id"] != first["review_id"]

    state["diff"] = SAMPLE_DIFF + "+print('changed')\n".replace("+print", "")
    # Use a valid added-line update to change hash.
    state["diff"] = PARTIAL_DIFF
    updated = client.post("/api/v1/review/github-url", json={"url": url}).json()
    assert updated["review_status"] == "updated"


@pytest.mark.anyio
async def test_gemini_provider_uses_header_not_query(monkeypatch):
    captured: dict = {}
    sample_report = {
        "findings": [
            {
                "file_path": "db.py",
                "line_start": 4,
                "severity": "High",
                "confidence": 90,
                "title": "SQL injection",
                "explanation": "f-string SQL query",
                "suggested_fix": "Use parameterized query",
            }
        ]
    }

    def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        captured["key_header"] = request.headers.get("x-goog-api-key")
        return httpx.Response(
            200,
            json={
                "candidates": [
                    {"content": {"parts": [{"text": json.dumps(sample_report)}]}}
                ]
            },
        )

    monkeypatch.setenv("LLM_PROVIDER", "gemini")
    monkeypatch.setenv("LLM_MODEL", "gemini-3.5-flash")
    monkeypatch.setenv("LLM_API_KEY", "dummy-gemini-key")

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as c:
        report = await agents.ask_agent("security", "db.py:4 | +cur.execute(f'x')", client=c)

    assert "dummy-gemini-key" not in captured["url"]
    assert captured["key_header"] == "dummy-gemini-key"
    assert len(report.findings) == 1
    assert report.findings[0].severity == "High"


@pytest.mark.anyio
async def test_anthropic_provider_request_and_parse(monkeypatch):
    captured: dict = {}
    sample_report = {
        "findings": [
            {
                "file_path": "db.py",
                "line_start": 5,
                "severity": "Critical",
                "confidence": 92,
                "title": "Unsafe pickle",
                "explanation": "pickle.loads executes arbitrary code",
                "suggested_fix": "Use json.loads",
            }
        ]
    }

    def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        captured["key_header"] = request.headers.get("x-api-key")
        captured["version"] = request.headers.get("anthropic-version")
        return httpx.Response(
            200,
            json={"content": [{"type": "text", "text": json.dumps(sample_report)}]},
        )

    monkeypatch.setenv("LLM_PROVIDER", "anthropic")
    monkeypatch.setenv("LLM_MODEL", "claude-3-5-sonnet-latest")
    monkeypatch.setenv("LLM_API_KEY", "dummy-anthropic-key")

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as c:
        report = await agents.ask_agent("security", "db.py:5 | +pickle.loads(b)", client=c)

    assert captured["url"] == "https://api.anthropic.com/v1/messages"
    assert captured["key_header"] == "dummy-anthropic-key"
    assert captured["version"] == "2023-06-01"
    assert len(report.findings) == 1
    assert report.findings[0].severity == "Critical"


def test_markdown_escapes_html_and_fences():
    f = Finding(
        file_path="a.py",
        line_start=1,
        severity="Low",
        confidence=50,
        title="<script>alert(1)</script>",
        explanation="```broken```",
        suggested_fix="<b>fix</b>",
    )
    md = render_markdown(10, "summary <img src=x>", [f])
    assert "<script>" not in md
    assert "<img" not in md
    assert "<b>" not in md
    assert "```broken```" not in md
    assert BANNER in md
