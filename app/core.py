from __future__ import annotations

import math
import re
import uuid
from datetime import UTC, datetime
from typing import Literal

from pydantic import BaseModel, Field
from unidiff import PatchSet

BANNER = "Human Review Required — Auto-Merge Disabled"

Severity = Literal["Critical", "High", "Medium", "Low"]
FindingStatus = Literal["open", "resolved", "false_positive"]
ReviewSource = Literal["diff", "upload", "github", "hook", "action", "extension"]

WEIGHTS: dict[str, float] = {
    "Critical": 0.60,
    "High": 0.35,
    "Medium": 0.12,
    "Low": 0.03,
}
SEVERITY_ORDER: list[str] = ["Critical", "High", "Medium", "Low"]

SKIP_PATTERN = re.compile(
    r"(^|/)(node_modules|dist|build|vendor|\.venv|__pycache__)/"
    r"|\.(md|txt|rst|lock|svg|png|jpg|jpeg|gif|ico|woff2?|pdf|zip)$"
    r"|\.min\."
    r"|(^|/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|poetry\.lock)$"
)


def utc_now_iso() -> str:
    return datetime.now(UTC).isoformat()


class Finding(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    agent: str = "quality"
    rule_id: str | None = None
    file_path: str
    line_start: int = Field(ge=1)
    severity: Severity
    confidence: int = Field(ge=0, le=100)
    title: str
    explanation: str
    suggested_fix: str
    status: FindingStatus = "open"


class Report(BaseModel):
    findings: list[Finding] = Field(default_factory=list)


class SkippedFile(BaseModel):
    path: str
    reason: str


class Review(BaseModel):
    review_id: str
    title: str = "Diff review"
    source: ReviewSource = "diff"
    source_url: str | None = None
    created_at: str = Field(default_factory=utc_now_iso)
    provider: str = "fake"
    overall_risk_score: int = Field(ge=0, le=100)
    summary: str
    requires_human_approval: Literal[True] = True
    banner: Literal["Human Review Required — Auto-Merge Disabled"] = BANNER
    findings: list[Finding] = Field(default_factory=list)
    skipped_files: list[SkippedFile] = Field(default_factory=list)
    raw_agent_outputs: dict = Field(default_factory=dict)
    markdown_report: str
    diff: str = ""


class ReviewSummary(BaseModel):
    review_id: str
    title: str
    source: ReviewSource
    source_url: str | None = None
    created_at: str
    provider: str
    overall_risk_score: int = Field(ge=0, le=100)
    summary: str
    requires_human_approval: Literal[True] = True
    banner: Literal["Human Review Required — Auto-Merge Disabled"] = BANNER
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


def _extract_python_candidate(patched_file) -> tuple[str, bool] | None:
    """Return (source_text, is_full_file) if a Python file diff may be parseable.

    - Added files contain complete source from line 1.
    - Single-hunk modified files starting at line 1 might be complete if the hunk
      covers the whole file. Partial hunks starting after line 1 are skipped so
      line numbers and AST validity are never misrepresented.
    """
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

        for hunk in patched_file:
            for line in hunk:
                value = line.value.rstrip("\r\n")
                if line.is_removed:
                    out.append(f"{path}:old{line.source_line_no} | -{value}")
                elif line.is_added or line.is_context:
                    line_map[(path, line.target_line_no)] = bool(line.is_added)
                    prefix = "+" if line.is_added else " "
                    out.append(f"{path}:{line.target_line_no} | {prefix}{value}")

    return ParsedDiff(
        rendered="\n".join(out),
        line_map=line_map,
        skipped=skipped,
        python_candidates=python_candidates,
    )


def compute_risk(findings: list[Finding]) -> int:
    open_findings = [f for f in findings if f.status == "open"]
    if not open_findings:
        return 0
    survival = math.prod(
        1.0 - WEIGHTS[f.severity] * (f.confidence / 100.0) for f in open_findings
    )
    return max(0, min(100, round(100 * (1.0 - survival))))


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
        valid.append(f.model_copy(update={"confidence": conf, "explanation": explanation}))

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
                    kept[idx] = (
                        existing.model_copy(update={"confidence": boosted}),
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
        f"**⚠️ {BANNER}.** This review is advisory only.",
        f"**Risk score:** {score}/100 ({open_count} open / {len(findings)} total finding(s))",
        safe_md(summary),
    ]
    for f in findings:
        status_tag = f" [{f.status}]" if f.status != "open" else ""
        rule_tag = f" `{safe_md(f.rule_id)}`" if f.rule_id else ""
        parts.append(
            f"<details><summary>{f.severity}: {safe_md(f.title)}{rule_tag}"
            f" ({safe_md(f.file_path)}:{f.line_start}, {f.confidence}%){status_tag}</summary>\n\n"
            f"**Agent:** {safe_md(f.agent)}\n\n"
            f"{safe_md(f.explanation)}\n\n"
            f"```text\n{safe_md(f.suggested_fix)}\n```\n</details>"
        )
    parts.append("A human must review this before merging.")
    return "\n\n".join(parts)
