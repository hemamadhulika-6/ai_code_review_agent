from __future__ import annotations

import json
import os
from collections import Counter
from pathlib import Path
from typing import Any

from sqlalchemy import (
    Boolean,
    Engine,
    ForeignKey,
    Integer,
    String,
    Text,
    create_engine,
    desc,
    func,
    select,
)
from sqlalchemy.orm import (
    DeclarativeBase,
    Mapped,
    Session,
    mapped_column,
    relationship,
    selectinload,
)

from .core import (
    BANNER,
    Finding,
    FindingStatus,
    Review,
    ReviewSummary,
    SkippedFile,
    compute_risk,
    render_markdown,
)


class Base(DeclarativeBase):
    pass


class ReviewRow(Base):
    __tablename__ = "reviews_v2"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False, default="Diff review")
    repo: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    pr_number: Mapped[int | None] = mapped_column(Integer, nullable=True)
    commit_sha: Mapped[str | None] = mapped_column(String(64), nullable=True)
    source: Mapped[str] = mapped_column(String(32), nullable=False, default="diff", index=True)
    source_url: Mapped[str | None] = mapped_column(String(512), nullable=True, index=True)
    review_scope: Mapped[str] = mapped_column(String(128), nullable=False, default="full diff")
    review_status: Mapped[str] = mapped_column(String(32), nullable=False, default="new")
    is_partial: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    static_only: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    diff_hash: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    provider: Mapped[str] = mapped_column(String(32), nullable=False, default="fake")
    overall_risk_score: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    summary: Mapped[str] = mapped_column(Text, nullable=False, default="")
    requires_human_approval: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    skipped_files_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    raw_agent_outputs_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    markdown_report: Mapped[str] = mapped_column(Text, nullable=False, default="")
    diff: Mapped[str] = mapped_column(Text, nullable=False, default="")

    findings: Mapped[list[FindingRow]] = relationship(
        back_populates="review",
        cascade="all, delete-orphan",
        order_by="FindingRow.position",
    )


class FindingRow(Base):
    __tablename__ = "findings_v2"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    review_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("reviews_v2.id", ondelete="CASCADE"), nullable=False, index=True
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    agent: Mapped[str] = mapped_column(String(64), nullable=False, default="quality", index=True)
    rule_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    file_path: Mapped[str] = mapped_column(String(512), nullable=False)
    line_start: Mapped[int] = mapped_column(Integer, nullable=False)
    line_end: Mapped[int] = mapped_column(Integer, nullable=False)
    severity: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    confidence: Mapped[int] = mapped_column(Integer, nullable=False)
    title: Mapped[str] = mapped_column(String(512), nullable=False)
    explanation: Mapped[str] = mapped_column(Text, nullable=False)
    suggested_fix: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="open", index=True)

    review: Mapped[ReviewRow] = relationship(back_populates="findings")


_ENGINE_CACHE: dict[str, Engine] = {}


def db_path() -> str:
    return os.getenv("DB_PATH", "reviews.db")


def _engine() -> Engine:
    path = db_path()
    engine = _ENGINE_CACHE.get(path)
    if engine is None:
        parent = Path(path).parent
        if str(parent) not in ("", "."):
            parent.mkdir(parents=True, exist_ok=True)
        url = f"sqlite:///{path}"
        engine = create_engine(url, connect_args={"check_same_thread": False}, future=True)
        Base.metadata.create_all(engine)
        _ENGINE_CACHE[path] = engine
    return engine


def init_db() -> None:
    _engine()


def _row_to_finding(row: FindingRow) -> Finding:
    return Finding(
        id=row.id,
        agent=row.agent,
        rule_id=row.rule_id,
        file_path=row.file_path,
        line_start=row.line_start,
        line_end=row.line_end,
        severity=row.severity,  # type: ignore[arg-type]
        confidence=row.confidence,
        title=row.title,
        explanation=row.explanation,
        suggested_fix=row.suggested_fix,
        status=row.status,  # type: ignore[arg-type]
    )


def _row_to_review(row: ReviewRow) -> Review:
    return Review(
        review_id=row.id,
        title=row.title,
        repo=row.repo,
        pr_number=row.pr_number,
        commit_sha=row.commit_sha,
        source=row.source,  # type: ignore[arg-type]
        source_url=row.source_url,
        review_scope=row.review_scope,
        review_status=row.review_status,  # type: ignore[arg-type]
        is_partial=bool(row.is_partial),
        static_only=bool(row.static_only),
        diff_hash=row.diff_hash,
        created_at=row.created_at,
        provider=row.provider,
        overall_risk_score=row.overall_risk_score,
        summary=row.summary,
        requires_human_approval=True,
        findings=[_row_to_finding(f) for f in row.findings],
        skipped_files=[
            SkippedFile.model_validate(item)
            for item in json.loads(row.skipped_files_json or "[]")
        ],
        raw_agent_outputs=json.loads(row.raw_agent_outputs_json or "{}"),
        markdown_report=row.markdown_report,
        diff=row.diff,
    )


def _row_to_summary(row: ReviewRow) -> ReviewSummary:
    open_findings = [f for f in row.findings if f.status == "open"]
    sev_counts = Counter(f.severity for f in open_findings)
    return ReviewSummary(
        review_id=row.id,
        title=row.title,
        repo=row.repo,
        pr_number=row.pr_number,
        commit_sha=row.commit_sha,
        source=row.source,  # type: ignore[arg-type]
        source_url=row.source_url,
        review_scope=row.review_scope,
        review_status=row.review_status,  # type: ignore[arg-type]
        is_partial=bool(row.is_partial),
        static_only=bool(row.static_only),
        created_at=row.created_at,
        provider=row.provider,
        overall_risk_score=row.overall_risk_score,
        summary=row.summary,
        total_findings=len(row.findings),
        open_findings=len(open_findings),
        critical_count=sev_counts.get("Critical", 0),
        high_count=sev_counts.get("High", 0),
        medium_count=sev_counts.get("Medium", 0),
        low_count=sev_counts.get("Low", 0),
    )


def save_review(review: Review) -> None:
    with Session(_engine()) as session:
        existing = session.get(ReviewRow, review.review_id)
        if existing is not None:
            session.delete(existing)
            session.flush()

        row = ReviewRow(
            id=review.review_id,
            title=review.title,
            repo=review.repo,
            pr_number=review.pr_number,
            commit_sha=review.commit_sha,
            source=review.source,
            source_url=review.source_url,
            review_scope=review.review_scope,
            review_status=review.review_status,
            is_partial=review.is_partial,
            static_only=review.static_only,
            diff_hash=review.diff_hash,
            created_at=review.created_at,
            provider=review.provider,
            overall_risk_score=review.overall_risk_score,
            summary=review.summary,
            requires_human_approval=True,
            skipped_files_json=json.dumps([s.model_dump() for s in review.skipped_files]),
            raw_agent_outputs_json=json.dumps(review.raw_agent_outputs),
            markdown_report=review.markdown_report,
            diff=review.diff,
        )
        for idx, f in enumerate(review.findings):
            row.findings.append(
                FindingRow(
                    id=f.id,
                    position=idx,
                    agent=f.agent,
                    rule_id=f.rule_id,
                    file_path=f.file_path,
                    line_start=f.line_start,
                    line_end=f.line_end or f.line_start,
                    severity=f.severity,
                    confidence=f.confidence,
                    title=f.title,
                    explanation=f.explanation,
                    suggested_fix=f.suggested_fix,
                    status=f.status,
                )
            )
        session.add(row)
        session.commit()


def get_review(review_id: str) -> Review | None:
    with Session(_engine()) as session:
        row = session.get(ReviewRow, review_id)
        if row is None:
            return None
        return _row_to_review(row)


def find_latest_by_source_url(source_url: str) -> Review | None:
    with Session(_engine()) as session:
        stmt = (
            select(ReviewRow)
            .where(ReviewRow.source_url == source_url)
            .order_by(desc(ReviewRow.created_at))
            .limit(1)
        )
        row = session.scalars(stmt).first()
        return _row_to_review(row) if row else None


def delete_review(review_id: str) -> bool:
    with Session(_engine()) as session:
        row = session.get(ReviewRow, review_id)
        if row is None:
            return False
        session.delete(row)
        session.commit()
        return True


def list_reviews(
    limit: int = 50,
    offset: int = 0,
    source: str | None = None,
    repo: str | None = None,
    min_risk: int | None = None,
    search: str | None = None,
) -> tuple[list[ReviewSummary], int]:
    stmt = select(ReviewRow)
    count_stmt = select(func.count(ReviewRow.id))

    if source:
        stmt = stmt.where(ReviewRow.source == source)
        count_stmt = count_stmt.where(ReviewRow.source == source)
    if repo:
        stmt = stmt.where(ReviewRow.repo == repo)
        count_stmt = count_stmt.where(ReviewRow.repo == repo)
    if min_risk is not None:
        stmt = stmt.where(ReviewRow.overall_risk_score >= min_risk)
        count_stmt = count_stmt.where(ReviewRow.overall_risk_score >= min_risk)
    if search:
        needle = f"%{search.lower()}%"
        cond = (
            func.lower(ReviewRow.title).like(needle)
            | func.lower(func.coalesce(ReviewRow.source_url, "")).like(needle)
            | func.lower(func.coalesce(ReviewRow.repo, "")).like(needle)
        )
        stmt = stmt.where(cond)
        count_stmt = count_stmt.where(cond)

    stmt = (
        stmt.options(selectinload(ReviewRow.findings))
        .order_by(desc(ReviewRow.created_at))
        .offset(offset)
        .limit(limit)
    )

    with Session(_engine()) as session:
        total = int(session.scalar(count_stmt) or 0)
        rows = session.scalars(stmt).all()
        items = [_row_to_summary(row) for row in rows]
    return items, total


def _recalculate_and_commit(session: Session, row: ReviewRow) -> Review:
    findings = [_row_to_finding(f) for f in row.findings]
    new_score = compute_risk(findings, static_only=bool(row.static_only))
    row.overall_risk_score = new_score
    row.markdown_report = render_markdown(
        new_score, row.summary, findings, title=row.title
    )
    session.commit()
    session.refresh(row)
    return _row_to_review(row)


def update_finding_status(
    review_id: str,
    finding_id: str,
    new_status: FindingStatus,
) -> Review | None:
    with Session(_engine()) as session:
        row = session.get(ReviewRow, review_id)
        if row is None:
            return None
        target = next((f for f in row.findings if f.id == finding_id), None)
        if target is None:
            raise KeyError(finding_id)
        target.status = new_status
        return _recalculate_and_commit(session, row)


def update_finding_status_by_id(
    finding_id: str,
    new_status: FindingStatus,
) -> Review | None:
    with Session(_engine()) as session:
        finding = session.get(FindingRow, finding_id)
        if finding is None:
            return None
        finding.status = new_status
        return _recalculate_and_commit(session, finding.review)


def compute_stats() -> dict[str, Any]:
    with Session(_engine()) as session:
        total_reviews, avg_risk_raw = session.execute(
            select(
                func.count(ReviewRow.id),
                func.coalesce(func.avg(ReviewRow.overall_risk_score), 0.0),
            )
        ).one()
        total_reviews = int(total_reviews or 0)
        avg_risk = round(float(avg_risk_raw or 0.0), 1) if total_reviews else 0.0

        source_rows = session.execute(
            select(ReviewRow.source, func.count(ReviewRow.id)).group_by(ReviewRow.source)
        ).all()
        by_source = {str(src): int(cnt) for src, cnt in source_rows}

        repo_rows = session.scalars(
            select(ReviewRow.repo)
            .where(ReviewRow.repo.is_not(None), ReviewRow.repo != "")
            .distinct()
            .order_by(ReviewRow.repo)
        ).all()
        repositories = [str(r) for r in repo_rows if r]

        status_rows = session.execute(
            select(FindingRow.status, func.count(FindingRow.id)).group_by(FindingRow.status)
        ).all()
        by_status: dict[str, int] = {"open": 0, "resolved": 0, "false_positive": 0}
        for st, cnt in status_rows:
            by_status[str(st)] = int(cnt)

        sev_rows = session.execute(
            select(FindingRow.severity, func.count(FindingRow.id)).group_by(
                FindingRow.severity
            )
        ).all()
        by_severity: dict[str, int] = {"Critical": 0, "High": 0, "Medium": 0, "Low": 0}
        for sev, cnt in sev_rows:
            by_severity[str(sev)] = int(cnt)

        open_sev_rows = session.execute(
            select(FindingRow.severity, func.count(FindingRow.id))
            .where(FindingRow.status == "open")
            .group_by(FindingRow.severity)
        ).all()
        open_by_severity: dict[str, int] = {
            "Critical": 0,
            "High": 0,
            "Medium": 0,
            "Low": 0,
        }
        for sev, cnt in open_sev_rows:
            open_by_severity[str(sev)] = int(cnt)

        agent_rows = session.execute(
            select(FindingRow.agent, func.count(FindingRow.id)).group_by(FindingRow.agent)
        ).all()
        by_agent = {str(agent): int(cnt) for agent, cnt in agent_rows}

        top_file_rows = session.execute(
            select(FindingRow.file_path, func.count(FindingRow.id))
            .group_by(FindingRow.file_path)
            .order_by(desc(func.count(FindingRow.id)), FindingRow.file_path)
            .limit(10)
        ).all()
        top_files = [
            {"file_path": str(path), "count": int(cnt)} for path, cnt in top_file_rows
        ]

        open_count_subq = (
            select(FindingRow.review_id, func.count(FindingRow.id).label("open_cnt"))
            .where(FindingRow.status == "open")
            .group_by(FindingRow.review_id)
            .subquery()
        )
        trend_rows = session.execute(
            select(
                ReviewRow.id,
                ReviewRow.title,
                ReviewRow.created_at,
                ReviewRow.overall_risk_score,
                func.coalesce(open_count_subq.c.open_cnt, 0),
            )
            .outerjoin(open_count_subq, open_count_subq.c.review_id == ReviewRow.id)
            .order_by(desc(ReviewRow.created_at))
            .limit(20)
        ).all()
        trend = [
            {
                "review_id": str(rid),
                "title": str(title),
                "created_at": str(created_at),
                "overall_risk_score": int(score),
                "open_findings": int(open_cnt),
            }
            for rid, title, created_at, score, open_cnt in reversed(trend_rows)
        ]

    return {
        "total_reviews": total_reviews,
        "average_risk_score": avg_risk,
        "total_findings": sum(by_status.values()),
        "open_findings": by_status["open"],
        "critical_open": open_by_severity["Critical"],
        "findings_by_status": by_status,
        "findings_by_severity": by_severity,
        "open_findings_by_severity": open_by_severity,
        "findings_by_agent": by_agent,
        "reviews_by_source": by_source,
        "repositories": repositories,
        "top_files": top_files,
        "risk_trend": trend,
        "requires_human_approval": True,
        "banner": BANNER,
    }
