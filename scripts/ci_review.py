#!/usr/bin/env python3
"""Run an advisory multi-agent code review on a git diff from CLI or CI.

Never approves or merges pull requests. Outputs Markdown or JSON.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import subprocess
import sys
from pathlib import Path

from dotenv import load_dotenv

# Ensure repo root is on sys.path when invoked directly.
ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

load_dotenv(override=False)

from app.agents import review_diff
from app.core import BANNER, DiffParseError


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


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=f"Advisory CI code review ({BANNER}).")
    source_group = parser.add_mutually_exclusive_group(required=True)
    source_group.add_argument("--staged", action="store_true", help="Review git staged diff")
    source_group.add_argument("--diff-file", type=Path, help="Path to unified diff file")
    parser.add_argument("--title", default="CI diff review", help="Review title")
    parser.add_argument("--output", type=Path, help="Optional file path to write report")
    parser.add_argument("--format", choices=("markdown", "json"), default="markdown")
    parser.add_argument(
        "--fail-on-score",
        type=int,
        default=None,
        help="Optional advisory exit code 1 if risk score >= threshold",
    )
    parser.add_argument(
        "--source",
        choices=("hook", "action", "diff"),
        default="action",
    )
    args = parser.parse_args(argv)

    if args.staged:
        diff_text = _read_git_staged()
    else:
        diff_text = args.diff_file.read_text(encoding="utf-8")

    if not diff_text.strip():
        print(f"No diff content to review. ({BANNER})")
        if args.output:
            args.output.write_text(
                f"<!-- multi-agent-code-review -->\n**{BANNER}** — No changes detected.\n",
                encoding="utf-8",
            )
        return 0

    try:
        result = asyncio.run(
            review_diff(
                diff_text,
                title=args.title,
                source=args.source,
                source_url=os.getenv("PR_URL") or None,
            )
        )
    except DiffParseError as exc:
        print(f"Invalid diff: {exc}", file=sys.stderr)
        return 2

    if args.format == "json":
        content = json.dumps(result.model_dump(), indent=2)
    else:
        content = f"<!-- multi-agent-code-review -->\n{result.markdown_report}\n"

    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(content, encoding="utf-8")
    else:
        print(content)

    if args.fail_on_score is not None and result.overall_risk_score >= args.fail_on_score:
        print(
            f"Advisory threshold reached: risk score {result.overall_risk_score}/100 >= {args.fail_on_score}.",
            file=sys.stderr,
        )
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
