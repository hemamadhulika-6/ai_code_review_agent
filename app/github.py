from __future__ import annotations

import os
import re
from dataclasses import dataclass
from urllib.parse import urlsplit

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


class GitHubUrlError(ValueError):
    """Raised when a URL fails strict GitHub URL validation."""


class GitHubFetchError(RuntimeError):
    """Raised when fetching a diff from api.github.com fails."""

    def __init__(self, message: str, status_code: int = 502):
        super().__init__(message)
        self.status_code = status_code


@dataclass(frozen=True)
class GitHubTarget:
    kind: str  # "pull" | "commit" | "compare"
    owner: str
    repo: str
    api_url: str
    canonical_url: str
    label: str


def _safe_ref(ref: str) -> bool:
    if not ref or ref.startswith("/") or ref.endswith("/"):
        return False
    return not (".." in ref or "\\" in ref or "//" in ref)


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
        if owner in (".", "..") or repo in (".", ".."):
            raise GitHubUrlError("Invalid repository path")
        api_url = f"{ALLOWED_API_HOST}/repos/{owner}/{repo}/pulls/{number}"
        return GitHubTarget(
            kind="pull",
            owner=owner,
            repo=repo,
            api_url=api_url,
            canonical_url=f"https://github.com/{owner}/{repo}/pull/{number}",
            label=f"{owner}/{repo}#{number}",
        )

    m = _COMMIT_RE.match(path)
    if m:
        owner, repo, sha = m.group(1), m.group(2), m.group(3)
        if owner in (".", "..") or repo in (".", ".."):
            raise GitHubUrlError("Invalid repository path")
        api_url = f"{ALLOWED_API_HOST}/repos/{owner}/{repo}/commits/{sha}"
        return GitHubTarget(
            kind="commit",
            owner=owner,
            repo=repo,
            api_url=api_url,
            canonical_url=f"https://github.com/{owner}/{repo}/commit/{sha}",
            label=f"{owner}/{repo}@{sha[:7]}",
        )

    m = _COMPARE_RE.match(path)
    if m:
        owner, repo, base, head = m.group(1), m.group(2), m.group(3), m.group(4)
        if owner in (".", "..") or repo in (".", ".."):
            raise GitHubUrlError("Invalid repository path")
        if not _safe_ref(base) or not _safe_ref(head):
            raise GitHubUrlError("Invalid compare refs")
        api_url = f"{ALLOWED_API_HOST}/repos/{owner}/{repo}/compare/{base}...{head}"
        return GitHubTarget(
            kind="compare",
            owner=owner,
            repo=repo,
            api_url=api_url,
            canonical_url=f"https://github.com/{owner}/{repo}/compare/{base}...{head}",
            label=f"{owner}/{repo} {base}...{head}",
        )

    raise GitHubUrlError(
        "Unsupported GitHub URL. Use a pull request, commit, or compare URL."
    )


async def fetch_github_diff(raw_url: str, client: httpx.AsyncClient | None = None) -> tuple[str, GitHubTarget]:
    target = parse_github_url(raw_url)
    # Defense in depth: verify outgoing URL strictly targets api.github.com.
    if not target.api_url.startswith(f"{ALLOWED_API_HOST}/repos/"):
        raise GitHubUrlError("Resolved API URL is not allowed")

    headers = {
        "Accept": "application/vnd.github.v3.diff",
        "User-Agent": "multi-agent-code-review/1.0",
    }
    token = os.getenv("GITHUB_TOKEN", "").strip()
    if token:
        headers["Authorization"] = f"Bearer {token}"

    owns_client = client is None
    if owns_client:
        client = httpx.AsyncClient(follow_redirects=False, timeout=20.0)
    try:
        async with client.stream(
            "GET", target.api_url, headers=headers, follow_redirects=False
        ) as response:
            if 300 <= response.status_code < 400:
                raise GitHubFetchError(
                    "Redirects from GitHub API are refused for security",
                    status_code=502,
                )
            if response.status_code == 404:
                raise GitHubFetchError(
                    "GitHub resource not found (or repository is private)",
                    status_code=404,
                )
            if response.status_code in (403, 429):
                raise GitHubFetchError(
                    "GitHub API rate limit or access denied",
                    status_code=response.status_code,
                )
            if response.status_code >= 400:
                raise GitHubFetchError(
                    f"GitHub API returned status {response.status_code}",
                    status_code=502,
                )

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
    except GitHubFetchError:
        raise
    except httpx.TimeoutException as exc:
        raise GitHubFetchError("Timed out contacting api.github.com", 504) from exc
    except httpx.HTTPError as exc:
        raise GitHubFetchError(f"Network error contacting api.github.com: {type(exc).__name__}", 502) from exc
    finally:
        if owns_client:
            await client.aclose()

    try:
        diff_text = b"".join(chunks).decode("utf-8")
    except UnicodeDecodeError as exc:
        raise GitHubFetchError("GitHub diff is not valid UTF-8", 502) from exc

    return diff_text, target
