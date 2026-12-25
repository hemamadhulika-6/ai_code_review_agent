from __future__ import annotations

import hashlib
import math
import re
import uuid
from datetime import UTC, datetime
from typing import Literal

from pydantic import BaseModel, Field, model_validator
from unidiff import PatchSet

BANNER = "HUMAN REVIEW REQUIRED — AUTO-MERGE DISABLED"

Severity = Literal["Critical", "High", "Medium", "Low"]
FindingStatus = Literal["open", "resolved", "false_positive"]
ReviewSource = Literal["diff", "upload", "github", "hook", "action", "extension"]
ReviewResultStatus = Literal["new", "unchanged", "updated"]

STATIC_AGENTS = frozenset({"bandit", "ruff"})
STATIC_ONLY_RISK_CAP = 30

WEIGHTS: dict[str, float] = {
    "Critical": 0.60,
    "High": 0.35,
    "Medium": 0.12,
    "Low": 0.03,
}
SEVERITY_ORDER: list[str] = ["Critical", "High", "Medium", "Low"]

SKIP_PATTERN = re.compile(
    r"(^|/)(node_modules|dist|build|vendor|\.venv|__pycache__|coverage|\.next)/"
    r"|\.(md|txt|rst|lock|svg|png|jpg|jpeg|gif|ico|woff2?|pdf|zip|map)$"
    r"|\.min\."
    r"|(^|/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|poetry\.lock|uv\.lock)$"
)


def utc_now_iso() -> str:
    return datetime.now(UTC).isoformat()


def hash_diff(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


class Finding(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    agent: str = "quality"
    rule_id: str | None = None
    file_path: str
    line_start: int = Field(ge=1)
    line_end: int | None = Field(default=None, ge=1)
    severity: Severity
    confidence: int = Field(ge=0, le=100)
    title: str
    explanation: str
    suggested_fix: str
    status: FindingStatus = "open"

    @model_validator(mode="after")
    def _ensure_line_end(self) -> Finding:
        if self.line_end is None or self.line_end < self.line_start:
            self.line_end = self.line_start
        return self


class Report(BaseModel):
    findings: list[Finding] = Field(default_factory=list)


class SkippedFile(BaseModel):
    path: str
    reason: str


class Review(BaseModel):
    review_id: str
    title: str = "Diff review"
    repo: str | None = None
    pr_number: int | None = None
    commit_sha: str | None = None
    source: ReviewSource = "diff"
    source_url: str | None = None
    review_scope: str = "full diff"
    review_status: ReviewResultStatus = "new"
    is_partial: bool = False
    static_only: bool = False
    diff_hash: str | None = None
    created_at: str = Field(default_factory=utc_now_iso)
    provider: str = "fake"
    overall_risk_score: int = Field(ge=0, le=100)
    summary: str
    requires_human_approval: Literal[True] = True
    banner: Literal["HUMAN REVIEW REQUIRED — AUTO-MERGE DISABLED"] = BANNER
    findings: list[Finding] = Field(default_factory=list)
    skipped_files: list[SkippedFile] = Field(default_factory=list)
    raw_agent_outputs: dict = Field(default_factory=dict)
    markdown_report: str
    diff: str = ""


class ReviewSummary(BaseModel):
    review_id: str
    title: str
    repo: str | None = None
    pr_number: int | None = None
    commit_sha: str | None = None
    source: ReviewSource
    source_url: str | None = None
    review_scope: str = "full diff"
    review_status: ReviewResultStatus = "new"
    is_partial: bool = False
    static_only: bool = False
    created_at: str
    provider: str
    overall_risk_score: int = Field(ge=0, le=100)
    summary: str
    requires_human_approval: Literal[True] = True
    banner: Literal["HUMAN REVIEW REQUIRED — AUTO-MERGE DISABLED"] = BANNER
    total_findings: int
    open_findings: int
    critical_count: int
    high_count: int
    medium_count: int
    low_count: int


class DiffParseError(ValueError):
    pass


class ParsedDiff(BaseModel):
    rendered: str
    line_map: dict[tuple[str, int], bool]
    skipped: list[SkippedFile]
    python_candidates: dict[str, tuple[str, bool]] = Field(default_factory=dict)
    file_blocks: dict[str, str] = Field(default_factory=dict)


def chunk_diff_blocks(
    file_blocks: dict[str, str],
    limit: int,
    max_chunks: int = 6,
) -> tuple[list[tuple[str, list[str], bool]], list[str]]:
    """Pack diff file blocks into LLM-safe chunks without cutting lines mid-line.

    Returns (chunks, unreviewed_files) where each chunk is
    (rendered_text, file_paths_in_chunk, is_partial_file_slice).
    """
    limit = max(limit, 1)
    max_chunks = max(max_chunks, 1)

    all_chunks: list[tuple[str, list[str], bool]] = []
    cur_parts: list[str] = []
    cur_files: list[str] = []
    cur_len = 0

    def flush() -> None:
        nonlocal cur_parts, cur_files, cur_len
        if cur_parts:
            all_chunks.append(("\n".join(cur_parts), list(cur_files), False))
            cur_parts = []
            cur_files = []
            cur_len = 0

    for path, block in file_blocks.items():
        block_len = len(block)
        if block_len <= limit:
            sep = 1 if cur_parts else 0
            if cur_parts and cur_len + sep + block_len > limit:
                flush()
                sep = 0
            cur_parts.append(block)
            cur_files.append(path)
            cur_len += sep + block_len
            continue

        # Single file block exceeds limit: split only on complete line boundaries.
        flush()
        piece_lines: list[str] = []
        piece_len = 0
        for line in block.splitlines():
            # Never split a single line in half even if it is unusually long.
            line_len = len(line)
            sep = 1 if piece_lines else 0
            if piece_lines and piece_len + sep + line_len > limit:
                all_chunks.append(("\n".join(piece_lines), [path], True))
                piece_lines = []
                piece_len = 0
                sep = 0
            piece_lines.append(line)
            piece_len += sep + line_len
        if piece_lines:
            all_chunks.append(("\n".join(piece_lines), [path], True))

    flush()

    if len(all_chunks) <= max_chunks:
        return all_chunks, []

    kept = all_chunks[:max_chunks]
    kept_paths: set[str] = set()
    for _, paths, _ in kept:
        kept_paths.update(paths)
    unreviewed: list[str] = []
    seen_unreviewed: set[str] = set()
    for _, paths, _ in all_chunks[max_chunks:]:
        for p in paths:
            if p not in kept_paths and p not in seen_unreviewed:
                seen_unreviewed.add(p)
                unreviewed.append(p)
            elif p in kept_paths and p not in seen_unreviewed:
                # Partially reviewed oversized file whose tail chunk was dropped.
                seen_unreviewed.add(p)
                unreviewed.append(f"{p} (partial — tail omitted)")
    return kept, unreviewed


def _extract_python_candidate(patched_file) -> tuple[str, bool] | None:
    if not patched_file.path.endswith(".py"):
        return None
    if patched_file.is_added_file:
        lines: list[str] = []
        for hunk in patched_file:
            for line in hunk:
                if line.is_added or line.is_context:
                    lines.append(line.value)
        return ("".join(lines), True)
    if len(patched_file) == 1 and patched_file[0].target_start == 1:
        lines = []
        for line in patched_file[0]:
            if line.is_added or line.is_context:
                lines.append(line.value)
        return ("".join(lines), False)
    return None


def parse_diff(text: str) -> ParsedDiff:
    if not text or not text.strip():
        raise DiffParseError("empty diff")
    try:
        patch = PatchSet(text)
    except Exception as exc:
        raise DiffParseError("invalid diff") from exc
    if not patch:
        raise DiffParseError("empty or invalid diff")

    out: list[str] = []
    line_map: dict[tuple[str, int], bool] = {}
    skipped: list[SkippedFile] = []
    python_candidates: dict[str, tuple[str, bool]] = {}
    file_blocks: dict[str, str] = {}

    for patched_file in patch:
        path = patched_file.path
        if patched_file.is_removed_file:
            skipped.append(SkippedFile(path=path, reason="deleted"))
            continue
        if patched_file.is_binary_file:
            skipped.append(SkippedFile(path=path, reason="binary"))
            continue
        if SKIP_PATTERN.search(path):
            skipped.append(SkippedFile(path=path, reason="docs/lock/generated"))
            continue

        candidate = _extract_python_candidate(patched_file)
        if candidate is not None:
            python_candidates[path] = candidate
        elif path.endswith(".py"):
            skipped.append(
                SkippedFile(path=path, reason="partial_python_skipped_for_static_analysis")
            )

        block_lines: list[str] = []
        for hunk in patched_file:
            for line in hunk:
                value = line.value.rstrip("\r\n")
                if line.is_removed:
                    rendered_line = f"{path}:old{line.source_line_no} | -{value}"
                    out.append(rendered_line)
                    block_lines.append(rendered_line)
                elif line.is_added or line.is_context:
                    line_map[(path, line.target_line_no)] = bool(line.is_added)
                    prefix = "+" if line.is_added else " "
                    rendered_line = f"{path}:{line.target_line_no} | {prefix}{value}"
                    out.append(rendered_line)
                    block_lines.append(rendered_line)
        if block_lines:
            file_blocks[path] = "\n".join(block_lines)

    return ParsedDiff(
        rendered="\n".join(out),
        line_map=line_map,
        skipped=skipped,
        python_candidates=python_candidates,
        file_blocks=file_blocks,
    )


def compute_risk(findings: list[Finding], *, static_only: bool = False) -> int:
    open_findings = [f for f in findings if f.status == "open"]
    if not open_findings:
        return 0
    survival = math.prod(
        1.0 - WEIGHTS[f.severity] * (f.confidence / 100.0) for f in open_findings
    )
    score = max(0, min(100, round(100 * (1.0 - survival))))
    only_static_findings = all(f.agent in STATIC_AGENTS for f in open_findings)
    if static_only or only_static_findings:
        return min(score, STATIC_ONLY_RISK_CAP)
    return score


def _title_words(text: str) -> set[str]:
    return set(re.findall(r"\w+", text.lower()))


def consolidate_findings(
    findings: list[Finding],
    line_map: dict[tuple[str, int], bool],
) -> list[Finding]:
    valid: list[Finding] = []
    for f in findings:
        is_added = line_map.get((f.file_path, f.line_start))
        if is_added is None:
            continue
        conf = min(f.confidence, 95)
        explanation = f.explanation
        if not is_added:
            conf = max(0, conf - 15)
            if "(line is context, not changed)" not in explanation:
                explanation = f"{explanation} (line is context, not changed)"
        line_end = f.line_end if (f.line_end and f.line_end >= f.line_start) else f.line_start
        valid.append(
            f.model_copy(
                update={
                    "confidence": conf,
                    "explanation": explanation,
                    "line_end": line_end,
                }
            )
        )

    valid.sort(
        key=lambda f: (
            SEVERITY_ORDER.index(f.severity),
            -f.confidence,
            f.file_path,
            f.line_start,
        )
    )

    kept: list[tuple[Finding, set[str]]] = []
    for f in valid:
        words_f = _title_words(f.title)
        merged = False
        for idx, (existing, seen_agents) in enumerate(kept):
            words_e = _title_words(existing.title)
            min_len = min(len(words_e), len(words_f))
            same_spot = (
                existing.file_path == f.file_path
                and abs(existing.line_start - f.line_start) <= 2
            )
            similar_title = min_len > 0 and len(words_e & words_f) >= 0.5 * min_len
            if same_spot and similar_title:
                if f.agent not in seen_agents:
                    seen_agents.add(f.agent)
                    boosted = min(100, existing.confidence + 5)
                    new_end = max(existing.line_end or existing.line_start, f.line_end or f.line_start)
                    kept[idx] = (
                        existing.model_copy(
                            update={"confidence": boosted, "line_end": new_end}
                        ),
                        seen_agents,
                    )
                merged = True
                break
        if not merged:
            kept.append((f, {f.agent}))

    return [item for item, _ in kept]


def safe_md(text: str) -> str:
    """Neutralize raw HTML and fenced code breakouts in advisory Markdown."""
    return (
        text.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace("```", "'''")
    )


def render_markdown(
    score: int,
    summary: str,
    findings: list[Finding],
    title: str = "AI Code Review",
) -> str:
    open_count = sum(1 for f in findings if f.status == "open")
    parts = [
        f"# {safe_md(title)}",
        f"**{BANNER}.** This review is advisory only.",
        f"**Risk score:** {score}/100 ({open_count} open / {len(findings)} total finding(s))",
        safe_md(summary),
    ]
    for f in findings:
        status_tag = f" [{f.status}]" if f.status != "open" else ""
        rule_tag = f" `{safe_md(f.rule_id)}`" if f.rule_id else ""
        line_label = (
            f"{f.line_start}-{f.line_end}"
            if f.line_end and f.line_end > f.line_start
            else str(f.line_start)
        )
        parts.append(
            f"<details><summary>{f.severity}: {safe_md(f.title)}{rule_tag}"
            f" ({safe_md(f.file_path)}:{line_label}, {f.confidence}%){status_tag}</summary>\n\n"
            f"**Agent:** {safe_md(f.agent)}\n\n"
            f"{safe_md(f.explanation)}\n\n"
            f"```text\n{safe_md(f.suggested_fix)}\n```\n</details>"
        )
    parts.append("A human must review this before merging.")
    return "\n\n".join(parts)
