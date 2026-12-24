from __future__ import annotations

import json
import os
import sqlite3
from collections import Counter
from contextlib import closing
from pathlib import Path
from typing import Any

from .core import (
    BANNER,
    FindingStatus,
    Review,
    ReviewSummary,
    compute_risk,
    render_markdown,
)


def db_path() -> str:
    return os.getenv("DB_PATH", "reviews.db")


def _connect() -> sqlite3.Connection:
    path = db_path()
    parent = Path(path).parent
    if str(parent) not in ("", "."):
        parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, timeout=10.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS reviews (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL DEFAULT 'Diff review',
            source TEXT NOT NULL DEFAULT 'diff',
            source_url TEXT,
            created_at TEXT NOT NULL,
            provider TEXT NOT NULL DEFAULT 'fake',
            overall_risk_score INTEGER NOT NULL DEFAULT 0,
            total_findings INTEGER NOT NULL DEFAULT 0,
            open_findings INTEGER NOT NULL DEFAULT 0,
            body TEXT NOT NULL
        )
        """
    )
    return conn


def init_db() -> None:
    with closing(_connect()) as conn, conn:
        conn.execute("SELECT 1")


def _migrate_columns(conn: sqlite3.Connection) -> None:
    existing = {
        row["name"] for row in conn.execute("PRAGMA table_info(reviews)").fetchall()
    }
    if "title" not in existing:
        conn.execute(
            "ALTER TABLE reviews ADD COLUMN title TEXT NOT NULL DEFAULT 'Diff review'"
        )
    if "source" not in existing:
        conn.execute(
            "ALTER TABLE reviews ADD COLUMN source TEXT NOT NULL DEFAULT 'diff'"
        )
    if "source_url" not in existing:
        conn.execute("ALTER TABLE reviews ADD COLUMN source_url TEXT")
    if "created_at" not in existing:
        conn.execute(
            "ALTER TABLE reviews ADD COLUMN created_at TEXT NOT NULL DEFAULT ''"
        )
    if "provider" not in existing:
        conn.execute(
            "ALTER TABLE reviews ADD COLUMN provider TEXT NOT NULL DEFAULT 'fake'"
        )
    if "overall_risk_score" not in existing:
        conn.execute(
            "ALTER TABLE reviews ADD COLUMN overall_risk_score INTEGER NOT NULL DEFAULT 0"
        )
    if "total_findings" not in existing:
        conn.execute(
            "ALTER TABLE reviews ADD COLUMN total_findings INTEGER NOT NULL DEFAULT 0"
        )
    if "open_findings" not in existing:
        conn.execute(
            "ALTER TABLE reviews ADD COLUMN open_findings INTEGER NOT NULL DEFAULT 0"
        )


def save_review(review: Review) -> None:
    open_count = sum(1 for f in review.findings if f.status == "open")
    with closing(_connect()) as conn, conn:
        _migrate_columns(conn)
        conn.execute(
            """
            INSERT OR REPLACE INTO reviews (
                id, title, source, source_url, created_at, provider,
                overall_risk_score, total_findings, open_findings, body
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                review.review_id,
                review.title,
                review.source,
                review.source_url,
                review.created_at,
                review.provider,
                review.overall_risk_score,
                len(review.findings),
                open_count,
                review.model_dump_json(),
            ),
        )


def get_review(review_id: str) -> Review | None:
    with closing(_connect()) as conn:
        _migrate_columns(conn)
        row = conn.execute(
            "SELECT body FROM reviews WHERE id = ?", (review_id,)
        ).fetchone()
    if not row:
        return None
    return Review.model_validate_json(row["body"])


def delete_review(review_id: str) -> bool:
    with closing(_connect()) as conn, conn:
        _migrate_columns(conn)
        cur = conn.execute("DELETE FROM reviews WHERE id = ?", (review_id,))
        return cur.rowcount > 0


def _to_summary(review: Review) -> ReviewSummary:
    sev_counts = Counter(f.severity for f in review.findings if f.status == "open")
    return ReviewSummary(
        review_id=review.review_id,
        title=review.title,
        source=review.source,
        source_url=review.source_url,
        created_at=review.created_at,
        provider=review.provider,
        overall_risk_score=review.overall_risk_score,
        summary=review.summary,
        total_findings=len(review.findings),
        open_findings=sum(1 for f in review.findings if f.status == "open"),
        critical_count=sev_counts.get("Critical", 0),
        high_count=sev_counts.get("High", 0),
        medium_count=sev_counts.get("Medium", 0),
        low_count=sev_counts.get("Low", 0),
    )


def list_reviews(
    limit: int = 50,
    offset: int = 0,
    source: str | None = None,
    min_risk: int | None = None,
    search: str | None = None,
) -> tuple[list[ReviewSummary], int]:
    clauses: list[str] = []
    params: list[Any] = []
    if source:
        clauses.append("source = ?")
        params.append(source)
    if min_risk is not None:
        clauses.append("overall_risk_score >= ?")
        params.append(min_risk)
    if search:
        clauses.append("(LOWER(title) LIKE ? OR LOWER(COALESCE(source_url, '')) LIKE ?)")
        needle = f"%{search.lower()}%"
        params.extend([needle, needle])

    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with closing(_connect()) as conn:
        _migrate_columns(conn)
        total = int(
            conn.execute(f"SELECT COUNT(*) FROM reviews {where}", params).fetchone()[0]
        )
        rows = conn.execute(
            f"""
            SELECT body FROM reviews
            {where}
            ORDER BY created_at DESC, rowid DESC
            LIMIT ? OFFSET ?
            """,
            [*params, limit, offset],
        ).fetchall()

    items = [_to_summary(Review.model_validate_json(row["body"])) for row in rows]
    return items, total


def update_finding_status(
    review_id: str,
    finding_id: str,
    new_status: FindingStatus,
) -> Review | None:
    review = get_review(review_id)
    if review is None:
        return None
    found = False
    updated_findings = []
    for f in review.findings:
        if f.id == finding_id:
            found = True
            updated_findings.append(f.model_copy(update={"status": new_status}))
        else:
            updated_findings.append(f)
    if not found:
        raise KeyError(finding_id)

    new_score = compute_risk(updated_findings)
    open_count = sum(1 for f in updated_findings if f.status == "open")
    updated = review.model_copy(
        update={
            "findings": updated_findings,
            "overall_risk_score": new_score,
            "markdown_report": render_markdown(
                new_score,
                review.summary,
                updated_findings,
                title=review.title,
            ),
            "raw_agent_outputs": {
                **review.raw_agent_outputs,
                "open_findings_count": open_count,
            },
        }
    )
    save_review(updated)
    return updated


def compute_stats() -> dict[str, Any]:
    with closing(_connect()) as conn:
        _migrate_columns(conn)
        rows = conn.execute(
            "SELECT body FROM reviews ORDER BY created_at DESC, rowid DESC"
        ).fetchall()

    reviews = [Review.model_validate_json(row["body"]) for row in rows]
    total_reviews = len(reviews)
    avg_risk = (
        round(sum(r.overall_risk_score for r in reviews) / total_reviews, 1)
        if total_reviews
        else 0.0
    )

    by_status: dict[str, int] = {"open": 0, "resolved": 0, "false_positive": 0}
    by_severity: dict[str, int] = {"Critical": 0, "High": 0, "Medium": 0, "Low": 0}
    open_by_severity: dict[str, int] = {
        "Critical": 0,
        "High": 0,
        "Medium": 0,
        "Low": 0,
    }
    by_agent: Counter[str] = Counter()
    by_source: Counter[str] = Counter()
    by_file: Counter[str] = Counter()

    for r in reviews:
        by_source[r.source] += 1
        for f in r.findings:
            by_status[f.status] = by_status.get(f.status, 0) + 1
            by_severity[f.severity] = by_severity.get(f.severity, 0) + 1
            if f.status == "open":
                open_by_severity[f.severity] = open_by_severity.get(f.severity, 0) + 1
            by_agent[f.agent] += 1
            by_file[f.file_path] += 1

    trend = [
        {
            "review_id": r.review_id,
            "title": r.title,
            "created_at": r.created_at,
            "overall_risk_score": r.overall_risk_score,
            "open_findings": sum(1 for f in r.findings if f.status == "open"),
        }
        for r in reversed(reviews[:20])
    ]

    # Ensure no raw secrets leak through stats.
    return json.loads(
        json.dumps(
            {
                "total_reviews": total_reviews,
                "average_risk_score": avg_risk,
                "total_findings": sum(by_status.values()),
                "open_findings": by_status["open"],
                "findings_by_status": by_status,
                "findings_by_severity": by_severity,
                "open_findings_by_severity": open_by_severity,
                "findings_by_agent": dict(by_agent),
                "reviews_by_source": dict(by_source),
                "top_files": [
                    {"file_path": path, "count": count}
                    for path, count in by_file.most_common(10)
                ],
                "risk_trend": trend,
                "requires_human_approval": True,
                "banner": BANNER,
            }
        )
    )
