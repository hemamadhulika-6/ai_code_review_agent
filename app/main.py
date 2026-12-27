from __future__ import annotations

import hmac
import os
from contextlib import asynccontextmanager

from dotenv import load_dotenv
from fastapi import (
    Depends,
    FastAPI,
    File,
    Form,
    Header,
    HTTPException,
    Query,
    UploadFile,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field

from .agents import (
    SUPPORTED_PROVIDERS,
    configured_providers,
    current_provider,
    provider_chain,
    review_diff,
)
from .core import (
    BANNER,
    DiffParseError,
    FindingStatus,
    Review,
    ReviewSummary,
    hash_diff,
)
from .db import (
    compute_stats,
    delete_review,
    find_latest_by_source_url,
    get_review,
    init_db,
    list_reviews,
    save_review,
    update_finding_status,
    update_finding_status_by_id,
)
from .github import GitHubFetchError, GitHubUrlError, fetch_github_diff
from .static_analysis import analyzer_availability

# Load .env automatically without overriding explicit environment variables.
load_dotenv(override=False)

MAX_UPLOAD_BYTES = 300_000
UPLOAD_FILE_PARAM = File(...)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    yield


app = FastAPI(
    title="AI-Powered Multi-Agent Automated Code Review Assistant",
    description=f"Advisory-only code review API. {BANNER}.",
    version="2.0.0",
    lifespan=lifespan,
)

_cors_origins = [
    origin.strip()
    for origin in os.getenv(
        "CORS_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8080,http://127.0.0.1:8080,http://localhost:3000,http://127.0.0.1:3000,http://localhost:8000,http://127.0.0.1:8000",
    ).split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_origin_regex=r"^(chrome-extension|moz-extension)://[a-z0-9-]+$",
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "X-API-Key"],
)


def require_api_key(x_api_key: str = Header("")):
    expected = os.getenv("REVIEW_API_KEY", "")
    if expected and not hmac.compare_digest(x_api_key.encode(), expected.encode()):
        raise HTTPException(status_code=401, detail="unauthorized")


class DiffIn(BaseModel):
    diff: str = Field(min_length=1, max_length=300_000)
    title: str = Field(default="Diff review", max_length=200)
    repo: str | None = Field(default=None, max_length=200)
    pr_number: int | None = Field(default=None, ge=1)
    commit_sha: str | None = Field(default=None, max_length=64)


class GitHubReviewIn(BaseModel):
    url: str = Field(min_length=1, max_length=500)
    force_re_review: bool = False


class FindingStatusIn(BaseModel):
    status: FindingStatus


class ReviewListOut(BaseModel):
    items: list[ReviewSummary]
    total: int
    limit: int
    offset: int
    requires_human_approval: bool = True
    banner: str = BANNER


def _health_payload() -> dict:
    prov = current_provider()
    return {
        "status": "ok",
        "llm_provider": prov,
        "provider_chain": provider_chain(),
        "configured_providers": configured_providers(),
        "supported_providers": list(SUPPORTED_PROVIDERS),
        "llm_model_configured": bool(
            os.getenv("LLM_MODEL", "").strip()
            or os.getenv(f"{prov.upper()}_MODEL", "").strip()
        ),
        "static_analyzers": analyzer_availability(),
        "github_token_configured": bool(os.getenv("GITHUB_TOKEN", "").strip()),
        "requires_human_approval": True,
        "banner": BANNER,
    }


@app.get("/")
def root():
    return {
        "name": "AI-Powered Multi-Agent Automated Code Review Assistant",
        "version": "2.0.0",
        "docs": "/docs",
        "health": "/api/v1/health",
        "requires_human_approval": True,
        "banner": BANNER,
    }


@app.get("/health")
def health():
    return _health_payload()


@app.get("/api/v1/health")
def api_health():
    return _health_payload()


@app.post(
    "/api/v1/review/diff",
    status_code=201,
    response_model=Review,
    dependencies=[Depends(require_api_key)],
)
async def create_diff_review(req: DiffIn) -> Review:
    try:
        result = await review_diff(
            req.diff,
            title=req.title,
            repo=req.repo.strip() if req.repo else None,
            pr_number=req.pr_number,
            commit_sha=req.commit_sha.strip() if req.commit_sha else None,
            source="diff",
            review_scope="manual diff",
        )
    except DiffParseError as exc:
        raise HTTPException(status_code=400, detail=f"invalid_diff: {exc}") from exc
    save_review(result)
    return result


@app.post(
    "/api/v1/review/upload",
    status_code=201,
    response_model=Review,
    dependencies=[Depends(require_api_key)],
)
async def upload_diff_review(
    file: UploadFile = UPLOAD_FILE_PARAM,
    title: str | None = Form(default=None),
    repo: str | None = Form(default=None),
    pr_number: int | None = Form(default=None),
    commit_sha: str | None = Form(default=None),
) -> Review:
    filename = file.filename or "uploaded.diff"
    data = await file.read(MAX_UPLOAD_BYTES + 1)
    if not data:
        raise HTTPException(status_code=400, detail="empty_file")
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="file_too_large")
    try:
        diff_text = data.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise HTTPException(status_code=400, detail="file_must_be_utf8") from exc
    try:
        result = await review_diff(
            diff_text,
            title=(title or filename).strip() or filename,
            repo=repo.strip() if repo else None,
            pr_number=pr_number,
            commit_sha=commit_sha.strip() if commit_sha else None,
            source="upload",
            review_scope="uploaded diff file",
        )
    except DiffParseError as exc:
        raise HTTPException(status_code=400, detail=f"invalid_diff: {exc}") from exc
    save_review(result)
    return result


async def _handle_github_review(req: GitHubReviewIn) -> Review:
    try:
        diff_text, target = await fetch_github_diff(req.url)
    except GitHubUrlError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except GitHubFetchError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    if len(diff_text) > 300_000:
        raise HTTPException(status_code=413, detail="diff_too_large")

    digest = hash_diff(diff_text)
    existing = find_latest_by_source_url(target.canonical_url)

    if existing is not None and existing.diff_hash == digest and not req.force_re_review:
        return existing.model_copy(
            update={
                "review_status": "unchanged",
                "review_scope": target.review_scope,
            }
        )

    result_status = "updated" if existing is not None else "new"
    try:
        result = await review_diff(
            diff_text,
            title=target.label,
            repo=f"{target.owner}/{target.repo}",
            pr_number=target.pr_number,
            commit_sha=target.commit_sha,
            source="github",
            source_url=target.canonical_url,
            review_scope=target.review_scope,
            review_status=result_status,  # type: ignore[arg-type]
        )
    except DiffParseError as exc:
        raise HTTPException(status_code=400, detail=f"invalid_diff: {exc}") from exc
    save_review(result)
    return result


@app.post(
    "/api/v1/review/github",
    status_code=201,
    response_model=Review,
    dependencies=[Depends(require_api_key)],
)
async def create_github_review(req: GitHubReviewIn) -> Review:
    return await _handle_github_review(req)


@app.post(
    "/api/v1/review/github-url",
    status_code=201,
    response_model=Review,
    dependencies=[Depends(require_api_key)],
)
async def create_github_url_review(req: GitHubReviewIn) -> Review:
    return await _handle_github_review(req)


@app.get(
    "/api/v1/reviews",
    response_model=ReviewListOut,
    dependencies=[Depends(require_api_key)],
)
def get_reviews(
    limit: int = Query(default=25, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    source: str | None = Query(default=None),
    repo: str | None = Query(default=None),
    min_risk: int | None = Query(default=None, ge=0, le=100),
    search: str | None = Query(default=None, max_length=120),
) -> ReviewListOut:
    items, total = list_reviews(
        limit=limit,
        offset=offset,
        source=source,
        repo=repo,
        min_risk=min_risk,
        search=search,
    )
    return ReviewListOut(items=items, total=total, limit=limit, offset=offset)


@app.get(
    "/api/v1/reviews/{review_id}",
    response_model=Review,
    dependencies=[Depends(require_api_key)],
)
def get_review_detail(review_id: str) -> Review:
    review = get_review(review_id)
    if review is None:
        raise HTTPException(status_code=404, detail="not_found")
    return review


@app.get(
    "/api/v1/reviews/{review_id}/diff",
    response_class=PlainTextResponse,
    dependencies=[Depends(require_api_key)],
)
def get_review_diff(review_id: str):
    review = get_review(review_id)
    if review is None:
        raise HTTPException(status_code=404, detail="not_found")
    return PlainTextResponse(content=review.diff, media_type="text/plain")


@app.get(
    "/api/v1/reviews/{review_id}/markdown",
    response_class=PlainTextResponse,
    dependencies=[Depends(require_api_key)],
)
def get_review_markdown(review_id: str):
    review = get_review(review_id)
    if review is None:
        raise HTTPException(status_code=404, detail="not_found")
    return PlainTextResponse(content=review.markdown_report, media_type="text/markdown")


@app.delete(
    "/api/v1/reviews/{review_id}",
    dependencies=[Depends(require_api_key)],
)
def remove_review(review_id: str):
    if not delete_review(review_id):
        raise HTTPException(status_code=404, detail="not_found")
    return {"deleted": True, "review_id": review_id}


@app.patch(
    "/api/v1/reviews/{review_id}/findings/{finding_id}",
    response_model=Review,
    dependencies=[Depends(require_api_key)],
)
def patch_finding_status(
    review_id: str,
    finding_id: str,
    req: FindingStatusIn,
) -> Review:
    try:
        updated = update_finding_status(review_id, finding_id, req.status)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="finding_not_found") from exc
    if updated is None:
        raise HTTPException(status_code=404, detail="review_not_found")
    return updated


@app.patch(
    "/api/v1/findings/{finding_id}/status",
    response_model=Review,
    dependencies=[Depends(require_api_key)],
)
def patch_finding_status_direct(
    finding_id: str,
    req: FindingStatusIn,
) -> Review:
    updated = update_finding_status_by_id(finding_id, req.status)
    if updated is None:
        raise HTTPException(status_code=404, detail="finding_not_found")
    return updated


@app.get("/api/v1/stats", dependencies=[Depends(require_api_key)])
def get_stats():
    return compute_stats()
