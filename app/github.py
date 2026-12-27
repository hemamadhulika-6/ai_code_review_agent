from __future__ import annotations

import os
import re
from dataclasses import dataclass
from urllib.parse import quote, urlsplit

import httpx

ALLOWED_HOST = "github.com"
ALLOWED_API_HOST = "https://api.github.com"
MAX_DIFF_BYTES = 1_000_000

_NAME = r"[A-Za-z0-9_.-]+"
_PR_RE = re.compile(rf"^/({_NAME})/({_NAME})/pull/(\d+)(?:/.*)?$")
_COMMIT_RE = re.compile(rf"^/({_NAME})/({_NAME})/commit/([0-9a-fA-F]{{7,40}})/?$")
_COMPARE_RE = re.compile(
    rf"^/({_NAME})/({_NAME})/compare/([A-Za-z0-9_.\-/]+?)\.\.\.([A-Za-z0-9_.\-/]+?)/?$"
)
_TREE_RE = re.compile(rf"^/({_NAME})/({_NAME})/tree/([A-Za-z0-9_.\-/]+)/?$")
_REPO_RE = re.compile(rf"^/({_NAME})/({_NAME})/?$")


class GitHubUrlError(ValueError):
    """Raised when a URL fails strict GitHub URL validation."""


class GitHubFetchError(RuntimeError):
    """Raised when fetching a diff from api.github.com fails."""

    def __init__(self, message: str, status_code: int = 502):
        super().__init__(message)
        self.status_code = status_code


@dataclass(frozen=True)
class GitHubTarget:
    kind: str  # "pull" | "commit" | "compare" | "repo" | "branch"
    owner: str
    repo: str
    api_url: str
    canonical_url: str
    label: str
    review_scope: str
    pr_number: int | None = None
    commit_sha: str | None = None
    branch: str | None = None


def _safe_ref(ref: str) -> bool:
    if not ref or ref.startswith("/") or ref.endswith("/"):
        return False
    return not (".." in ref or "\\" in ref or "//" in ref)


def _valid_owner_repo(owner: str, repo: str) -> bool:
    return owner not in (".", "..") and repo not in (".", "..")


def parse_github_url(raw_url: str) -> GitHubTarget:
    url = (raw_url or "").strip()
    if not url:
        raise GitHubUrlError("URL is required")
    parts = urlsplit(url)
    if parts.scheme != "https":
        raise GitHubUrlError("Only https://github.com URLs are allowed")
    if parts.username or parts.password:
        raise GitHubUrlError("URLs with credentials are not allowed")
    if (parts.hostname or "").lower() != ALLOWED_HOST:
        raise GitHubUrlError("Only https://github.com URLs are allowed")
    if parts.port not in (None, 443):
        raise GitHubUrlError("Non-standard ports are not allowed")

    path = parts.path
    m = _PR_RE.match(path)
    if m:
        owner, repo, number = m.group(1), m.group(2), m.group(3)
        if not _valid_owner_repo(owner, repo):
            raise GitHubUrlError("Invalid repository path")
        return GitHubTarget(
            kind="pull",
            owner=owner,
            repo=repo,
            api_url=f"{ALLOWED_API_HOST}/repos/{owner}/{repo}/pulls/{number}",
            canonical_url=f"https://github.com/{owner}/{repo}/pull/{number}",
            label=f"{owner}/{repo}#{number}",
            review_scope="pull request diff",
            pr_number=int(number),
        )

    m = _COMMIT_RE.match(path)
    if m:
        owner, repo, sha = m.group(1), m.group(2), m.group(3)
        if not _valid_owner_repo(owner, repo):
            raise GitHubUrlError("Invalid repository path")
        return GitHubTarget(
            kind="commit",
            owner=owner,
            repo=repo,
            api_url=f"{ALLOWED_API_HOST}/repos/{owner}/{repo}/commits/{sha}",
            canonical_url=f"https://github.com/{owner}/{repo}/commit/{sha}",
            label=f"{owner}/{repo}@{sha[:7]}",
            review_scope="single commit diff",
            commit_sha=sha,
        )

    m = _COMPARE_RE.match(path)
    if m:
        owner, repo, base, head = m.group(1), m.group(2), m.group(3), m.group(4)
        if not _valid_owner_repo(owner, repo):
            raise GitHubUrlError("Invalid repository path")
        if not _safe_ref(base) or not _safe_ref(head):
            raise GitHubUrlError("Invalid compare refs")
        return GitHubTarget(
            kind="compare",
            owner=owner,
            repo=repo,
            api_url=f"{ALLOWED_API_HOST}/repos/{owner}/{repo}/compare/{base}...{head}",
            canonical_url=f"https://github.com/{owner}/{repo}/compare/{base}...{head}",
            label=f"{owner}/{repo} {base}...{head}",
            review_scope=f"compare {base}...{head}",
        )

    m = _TREE_RE.match(path)
    if m:
        owner, repo, branch = m.group(1), m.group(2), m.group(3)
        if not _valid_owner_repo(owner, repo):
            raise GitHubUrlError("Invalid repository path")
        if not _safe_ref(branch):
            raise GitHubUrlError("Invalid branch ref")
        encoded_branch = quote(branch, safe="/-._")
        return GitHubTarget(
            kind="branch",
            owner=owner,
            repo=repo,
            api_url=f"{ALLOWED_API_HOST}/repos/{owner}/{repo}/commits/{encoded_branch}",
            canonical_url=f"https://github.com/{owner}/{repo}/tree/{branch}",
            label=f"{owner}/{repo}@{branch} (latest commit)",
            review_scope=f"latest commit only (branch: {branch})",
            branch=branch,
        )

    m = _REPO_RE.match(path)
    if m:
        owner, repo = m.group(1), m.group(2)
        if not _valid_owner_repo(owner, repo):
            raise GitHubUrlError("Invalid repository path")
        return GitHubTarget(
            kind="repo",
            owner=owner,
            repo=repo,
            api_url=f"{ALLOWED_API_HOST}/repos/{owner}/{repo}/commits/HEAD",
            canonical_url=f"https://github.com/{owner}/{repo}",
            label=f"{owner}/{repo} (latest commit)",
            review_scope="latest commit only (default branch HEAD)",
        )

    raise GitHubUrlError(
        "Unsupported GitHub URL. Use a pull request, commit, compare, repository, or branch/tree URL."
    )


def _base_headers(accept: str) -> dict[str, str]:
    headers = {
        "Accept": accept,
        "User-Agent": "multi-agent-code-review/2.0",
    }
    token = os.getenv("GITHUB_TOKEN", "").strip()
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return headers


def _check_status(status_code: int, headers: httpx.Headers | None = None) -> None:
    if 300 <= status_code < 400:
        raise GitHubFetchError(
            "Redirects from GitHub API are refused for security",
            status_code=502,
        )
    if status_code == 404:
        raise GitHubFetchError(
            "GitHub resource not found (or repository is private)",
            status_code=404,
        )
    if status_code in (403, 429):
        hdrs = headers or httpx.Headers()
        remaining = hdrs.get("x-ratelimit-remaining", "").strip()
        retry_after = hdrs.get("retry-after", "").strip()
        has_token = bool(os.getenv("GITHUB_TOKEN", "").strip())
        if status_code == 429 or remaining == "0":
            hint = (
                "Rate limit reached even with GITHUB_TOKEN; wait briefly and retry."
                if has_token
                else "Shared cloud IP hit GitHub's anonymous 60 req/hr limit. Set a free GITHUB_TOKEN env var on your backend (5,000 req/hr)."
            )
            extra = f" Retry-After: {retry_after}s." if retry_after else ""
            raise GitHubFetchError(
                f"GitHub API rate limit exceeded. {hint}{extra}",
                status_code=status_code,
            )
        raise GitHubFetchError(
            "GitHub API access denied (repository may be private or token lacks read access).",
            status_code=status_code,
        )
    if status_code >= 400:
        raise GitHubFetchError(
            f"GitHub API returned status {status_code}",
            status_code=502,
        )


async def fetch_github_diff(
    raw_url: str,
    client: httpx.AsyncClient | None = None,
) -> tuple[str, GitHubTarget]:
    target = parse_github_url(raw_url)
    if not target.api_url.startswith(f"{ALLOWED_API_HOST}/repos/"):
        raise GitHubUrlError("Resolved API URL is not allowed")

    owns_client = client is None
    if owns_client:
        client = httpx.AsyncClient(follow_redirects=False, timeout=20.0)
    try:
        resolved_sha = target.commit_sha
        diff_url = target.api_url

        # For repo and branch/tree URLs, resolve latest commit SHA first so we can
        # accurately track unchanged/updated reviews and report the exact commit.
        if target.kind in ("repo", "branch"):
            meta_resp = await client.get(
                target.api_url,
                headers=_base_headers("application/vnd.github+json"),
                follow_redirects=False,
            )
            _check_status(meta_resp.status_code, meta_resp.headers)
            meta_data = meta_resp.json()
            sha = str(meta_data.get("sha") or "")
            if sha and re.fullmatch(r"[0-9a-fA-F]{7,40}", sha):
                resolved_sha = sha
                diff_url = f"{ALLOWED_API_HOST}/repos/{target.owner}/{target.repo}/commits/{sha}"
                target = GitHubTarget(
                    kind=target.kind,
                    owner=target.owner,
                    repo=target.repo,
                    api_url=diff_url,
                    canonical_url=target.canonical_url,
                    label=f"{target.owner}/{target.repo}@{sha[:7]}",
                    review_scope=target.review_scope,
                    commit_sha=sha,
                    branch=target.branch,
                )

        if not diff_url.startswith(f"{ALLOWED_API_HOST}/repos/"):
            raise GitHubUrlError("Resolved API URL is not allowed")

        async with client.stream(
            "GET",
            diff_url,
            headers=_base_headers("application/vnd.github.v3.diff"),
            follow_redirects=False,
        ) as response:
            _check_status(response.status_code, response.headers)
            chunks: list[bytes] = []
            total = 0
            async for chunk in response.aiter_bytes():
                total += len(chunk)
                if total > MAX_DIFF_BYTES:
                    raise GitHubFetchError(
                        "Fetched diff exceeds maximum allowed size",
                        status_code=413,
                    )
                chunks.append(chunk)

        if resolved_sha and target.commit_sha != resolved_sha:
            target = GitHubTarget(
                kind=target.kind,
                owner=target.owner,
                repo=target.repo,
                api_url=target.api_url,
                canonical_url=target.canonical_url,
                label=target.label,
                review_scope=target.review_scope,
                pr_number=target.pr_number,
                commit_sha=resolved_sha,
                branch=target.branch,
            )
    except GitHubFetchError:
        raise
    except httpx.TimeoutException as exc:
        raise GitHubFetchError("Timed out contacting api.github.com", 504) from exc
    except httpx.HTTPError as exc:
        raise GitHubFetchError(
            f"Network error contacting api.github.com: {type(exc).__name__}", 502
        ) from exc
    finally:
        if owns_client:
            await client.aclose()

    try:
        diff_text = b"".join(chunks).decode("utf-8")
    except UnicodeDecodeError as exc:
        raise GitHubFetchError("GitHub diff is not valid UTF-8", 502) from exc

    return diff_text, target
