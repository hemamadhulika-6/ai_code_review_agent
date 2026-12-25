#!/usr/bin/env python3
"""Run an advisory multi-agent code review on a git diff from CLI, hook, or CI.

Supports offline mode (default) and API mode (--api-url).
Never approves, rejects, or merges pull requests.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import subprocess
import sys
from pathlib import Path

import httpx
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

load_dotenv(override=False)

from app.agents import review_diff
from app.core import BANNER, SEVERITY_ORDER, DiffParseError, Review

SEV_RANK = {name: idx for idx, name in enumerate(reversed(SEVERITY_ORDER))}


def _read_git_staged() -> str:
    proc = subprocess.run(
        ["git", "diff", "--cached", "--unified=3"],
        capture_output=True,
        text=True,
        shell=False,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip() or "git diff --cached failed")
    return proc.stdout


def _review_via_api(api_url: str, diff_text: str, title: str) -> Review:
    url = f"{api_url.rstrip('/')}/api/v1/review/diff"
    headers = {"Content-Type": "application/json"}
    api_key = os.getenv("REVIEW_API_KEY", "").strip()
    if api_key:
        headers["X-API-Key"] = api_key
    with httpx.Client(timeout=60.0) as client:
        resp = client.post(url, json={"diff": diff_text, "title": title}, headers=headers)
        resp.raise_for_status()
        return Review.model_validate(resp.json())


def _emit_annotations(review: Review) -> None:
    for f in review.findings:
        if f.status != "open":
            continue
        level = "warning" if f.severity in ("Critical", "High", "Medium") else "notice"
        safe_title = f"{f.severity}: {f.title}".replace("%", "%25").replace("\r", "").replace("\n", " ")
        safe_msg = f"[{f.agent}] {f.explanation}".replace("%", "%25").replace("\r", "").replace("\n", " ")
        print(f"::{level} file={f.file_path},line={f.line_start},endLine={f.line_end or f.line_start},title={safe_title}::{safe_msg}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=f"Advisory CI code review ({BANNER}).")
    source_group = parser.add_mutually_exclusive_group(required=True)
    source_group.add_argument("--staged", action="store_true", help="Review git staged diff")
    source_group.add_argument("--diff-file", type=Path, help="Path to unified diff file")
    parser.add_argument("--title", default="CI diff review", help="Review title")
    parser.add_argument("--output", type=Path, help="Optional file path to write report")
    parser.add_argument("--format", choices=("markdown", "json"), default="markdown")
    parser.add_argument("--api-url", default="", help="Optional backend API URL (API mode)")
    parser.add_argument(
        "--min-severity",
        choices=("Low", "Medium", "High", "Critical"),
        default=None,
        help="Optional severity threshold (triggers non-zero exit when --strict is set)",
    )
    parser.add_argument(
        "--strict",
        action="store_true",
        help="Fail closed (exit 1) on errors or findings at/above --min-severity",
    )
    parser.add_argument(
        "--fail-on-score",
        type=int,
        default=None,
        help="Optional advisory exit code 1 if risk score >= threshold",
    )
    parser.add_argument(
        "--annotations",
        action="store_true",
        help="Print GitHub Actions workflow annotations",
    )
    parser.add_argument(
        "--step-summary",
        action="store_true",
        help="Append Markdown report to GITHUB_STEP_SUMMARY when set",
    )
    parser.add_argument(
        "--source",
        choices=("hook", "action", "diff"),
        default="action",
    )
    args = parser.parse_args(argv)

    try:
        diff_text = _read_git_staged() if args.staged else args.diff_file.read_text(encoding="utf-8")
    except OSError as exc:
        print(f"Could not read diff: {exc}", file=sys.stderr)
        return 1 if args.strict else 0
    except RuntimeError as exc:
        print(f"Could not read staged diff: {exc}", file=sys.stderr)
        return 1 if args.strict else 0

    if not diff_text.strip():
        msg = f"<!-- multi-agent-code-review -->\n**{BANNER}** — No changes detected.\n"
        print(f"No diff content to review. ({BANNER})")
        if args.output:
            args.output.write_text(msg, encoding="utf-8")
        return 0

    try:
        if args.api_url.strip():
            result = _review_via_api(args.api_url.strip(), diff_text, args.title)
        else:
            result = asyncio.run(
                review_diff(
                    diff_text,
                    title=args.title,
                    source=args.source,
                    source_url=os.getenv("PR_URL") or None,
                    review_scope="staged diff" if args.staged else "diff file",
                )
            )
    except DiffParseError as exc:
        print(f"Invalid diff: {exc}", file=sys.stderr)
        return 2 if args.strict else 0
    except (httpx.HTTPError, ValueError, RuntimeError) as exc:
        print(f"Advisory review unavailable ({type(exc).__name__}); failing {'closed' if args.strict else 'open'}.", file=sys.stderr)
        return 1 if args.strict else 0

    if args.format == "json":
        content = json.dumps(result.model_dump(), indent=2)
    else:
        content = f"<!-- multi-agent-code-review -->\n{result.markdown_report}\n"

    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(content, encoding="utf-8")
    else:
        print(content)

    if args.annotations:
        _emit_annotations(result)

    summary_path = os.getenv("GITHUB_STEP_SUMMARY", "").strip()
    if args.step_summary and summary_path:
        with open(summary_path, "a", encoding="utf-8") as fh:
            fh.write(f"\n{result.markdown_report}\n")

    min_sev = args.min_severity
    if min_sev is not None:
        threshold = SEV_RANK[min_sev]
        matching = [f for f in result.findings if f.status == "open" and SEV_RANK[f.severity] >= threshold]
        if matching:
            print(
                f"{len(matching)} open finding(s) at or above {min_sev} severity.",
                file=sys.stderr,
            )
            if args.strict:
                return 1

    if args.fail_on_score is not None and result.overall_risk_score >= args.fail_on_score:
        print(
            f"Advisory threshold reached: risk score {result.overall_risk_score}/100 >= {args.fail_on_score}.",
            file=sys.stderr,
        )
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
