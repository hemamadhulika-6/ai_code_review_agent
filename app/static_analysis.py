from __future__ import annotations

import ast
import asyncio
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

from .core import Finding, Severity

BANDIT_SEV: dict[str, Severity] = {
    "HIGH": "High",
    "MEDIUM": "Medium",
    "LOW": "Low",
}
BANDIT_CONF: dict[str, int] = {
    "HIGH": 90,
    "MEDIUM": 70,
    "LOW": 50,
}


def analyzer_availability() -> dict[str, bool]:
    return {
        "bandit": _module_available("bandit"),
        "ruff": _module_available("ruff") or shutil.which("ruff") is not None,
    }


def _module_available(module_name: str) -> bool:
    import importlib.util

    return importlib.util.find_spec(module_name) is not None


def _run_bandit(tmp_path: Path, display_path: str) -> tuple[list[Finding], dict[str, Any]]:
    if not _module_available("bandit"):
        return [], {"available": False, "error": "bandit not installed"}

    try:
        proc = subprocess.run(
            [sys.executable, "-m", "bandit", "-f", "json", "-q", str(tmp_path)],
            capture_output=True,
            text=True,
            timeout=15,
            shell=False,
            check=False,
        )
    except (OSError, subprocess.SubprocessError) as exc:
        return [], {"available": True, "error": type(exc).__name__}

    # Bandit returns 0 (no issues) or 1 (issues found); >1 indicates error.
    if proc.returncode not in (0, 1) and not proc.stdout.strip():
        return [], {"available": True, "error": f"exit_code_{proc.returncode}"}

    try:
        payload = json.loads(proc.stdout or "{}")
    except json.JSONDecodeError:
        return [], {"available": True, "error": "invalid_json"}

    findings: list[Finding] = []
    for item in payload.get("results", []):
        line_no = int(item.get("line_number") or 1)
        line_no = max(line_no, 1)
        test_id = str(item.get("test_id") or "")
        test_name = str(item.get("test_name") or "security issue")
        issue_text = str(item.get("issue_text") or "").strip()
        sev = BANDIT_SEV.get(str(item.get("issue_severity", "MEDIUM")).upper(), "Medium")
        conf = BANDIT_CONF.get(str(item.get("issue_confidence", "MEDIUM")).upper(), 70)
        more_info = str(item.get("more_info") or "").strip()
        fix = f"Review Bandit rule {test_id} ({test_name})."
        if more_info:
            fix += f" Reference: {more_info}"
        findings.append(
            Finding(
                agent="bandit",
                rule_id=test_id or None,
                file_path=display_path,
                line_start=line_no,
                severity=sev,
                confidence=conf,
                title=f"Bandit {test_id}: {test_name.replace('_', ' ')}".strip(),
                explanation=issue_text or f"Bandit flagged {test_id}.",
                suggested_fix=fix,
            )
        )
    return findings, {"available": True, "count": len(findings)}


def _ruff_severity(code: str) -> Severity:
    if code.startswith("S"):
        return "High"
    if code.startswith(("F", "B", "E9")):
        return "Medium"
    return "Low"


def _run_ruff(tmp_path: Path, display_path: str) -> tuple[list[Finding], dict[str, Any]]:
    cmd: list[str] | None = None
    if _module_available("ruff"):
        cmd = [sys.executable, "-m", "ruff"]
    elif shutil.which("ruff"):
        cmd = ["ruff"]
    if cmd is None:
        return [], {"available": False, "error": "ruff not installed"}

    full_cmd = [
        *cmd,
        "check",
        "--output-format",
        "json",
        "--no-cache",
        "--select",
        "E,F,W,B,S",
        str(tmp_path),
    ]
    try:
        proc = subprocess.run(
            full_cmd,
            capture_output=True,
            text=True,
            timeout=15,
            shell=False,
            check=False,
        )
    except (OSError, subprocess.SubprocessError) as exc:
        return [], {"available": True, "error": type(exc).__name__}

    if proc.returncode not in (0, 1) and not proc.stdout.strip():
        return [], {"available": True, "error": f"exit_code_{proc.returncode}"}

    try:
        items = json.loads(proc.stdout or "[]")
    except json.JSONDecodeError:
        return [], {"available": True, "error": "invalid_json"}

    findings: list[Finding] = []
    for item in items:
        code = str(item.get("code") or "")
        message = str(item.get("message") or "").strip()
        loc = item.get("location") or {}
        line_no = int(loc.get("row") or 1)
        line_no = max(line_no, 1)
        fix_obj = item.get("fix") or {}
        suggested = str(fix_obj.get("message") or f"Fix Ruff rule {code or 'lint issue'}.")
        findings.append(
            Finding(
                agent="ruff",
                rule_id=code or None,
                file_path=display_path,
                line_start=line_no,
                severity=_ruff_severity(code),
                confidence=85 if code.startswith(("F", "S")) else 75,
                title=f"Ruff {code}: {message[:80]}".strip(": "),
                explanation=message or f"Ruff reported {code}.",
                suggested_fix=suggested,
            )
        )
    return findings, {"available": True, "count": len(findings)}


def run_static_analysis_sync(
    python_candidates: dict[str, tuple[str, bool]],
) -> tuple[list[Finding], dict[str, Any]]:
    """Run Bandit and Ruff on parseable Python candidates from the diff.

    Partial or syntactically invalid Python snippets are skipped cleanly.
    """
    all_findings: list[Finding] = []
    bandit_meta: dict[str, Any] = {"files_checked": [], "skipped": [], "errors": {}}
    ruff_meta: dict[str, Any] = {"files_checked": [], "skipped": [], "errors": {}}

    if not python_candidates:
        return [], {"bandit": bandit_meta, "ruff": ruff_meta}

    with tempfile.TemporaryDirectory(prefix="macr_static_") as tmp_dir:
        base = Path(tmp_dir)
        for idx, (display_path, (source_text, _is_full)) in enumerate(
            python_candidates.items()
        ):
            try:
                ast.parse(source_text, filename=display_path)
            except SyntaxError:
                reason = "does_not_parse_as_python"
                bandit_meta["skipped"].append({"path": display_path, "reason": reason})
                ruff_meta["skipped"].append({"path": display_path, "reason": reason})
                continue

            safe_name = f"file_{idx}.py"
            tmp_file = base / safe_name
            tmp_file.write_text(source_text, encoding="utf-8")

            b_findings, b_info = _run_bandit(tmp_file, display_path)
            all_findings.extend(b_findings)
            if "error" in b_info:
                bandit_meta["errors"][display_path] = b_info["error"]
            else:
                bandit_meta["files_checked"].append(display_path)

            r_findings, r_info = _run_ruff(tmp_file, display_path)
            all_findings.extend(r_findings)
            if "error" in r_info:
                ruff_meta["errors"][display_path] = r_info["error"]
            else:
                ruff_meta["files_checked"].append(display_path)

    return all_findings, {"bandit": bandit_meta, "ruff": ruff_meta}


async def run_static_analysis(
    python_candidates: dict[str, tuple[str, bool]],
) -> tuple[list[Finding], dict[str, Any]]:
    return await asyncio.to_thread(run_static_analysis_sync, python_candidates)
