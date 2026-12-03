"""Budget cost lines for the project statement's budget vs actual sheet."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import get_active_profile_id
from app.modules.practice.flags import require_feature
from app.modules.practice.models import PracticeProject, PracticeProjectBudget, PracticeProjectBudgetLine
from app.modules.practice.schemas import BudgetLineIn, BudgetLineOut, BudgetOut, BudgetReplace
from app.services.money import to_decimal

router = APIRouter(tags=["practice"])

_MAX_LINES = 200
_MAX_AMOUNT = Decimal("1000000000000")
_TWOPLACES = Decimal("0.01")


def line_total(quantity: Decimal, value: Decimal) -> Decimal:
    return (quantity * value).quantize(_TWOPLACES, rounding=ROUND_HALF_UP)


def _project(db: Session, profile_id: int, project_id: int) -> PracticeProject:
    row = (
        db.query(PracticeProject)
        .filter(PracticeProject.id == project_id, PracticeProject.user_profile_id == profile_id)
        .first()
    )
    if not row:
        raise HTTPException(404, "Project not found")
    return row


_LineRow = tuple[str, Decimal, Decimal, str | None, bool, str]


def _section_name(row: BudgetLineIn) -> str:
    section = (row.section or "cost").strip().lower()
    if section not in ("cost", "income"):
        raise HTTPException(400, "A budget line is either cost or income")
    return section


def _clean_line(row: BudgetLineIn) -> _LineRow:
    description = (row.description or "").strip()
    if len(description) > 240:
        raise HTTPException(400, "Line name is too long")
    heading = bool(row.is_heading)
    if heading and len(description) > 80:
        raise HTTPException(400, "Heading is too long")
    section = _section_name(row)
    # Income is one amount. Quantity stays 1 so the value is the line.
    if heading:
        quantity = Decimal("0.00")
    elif section == "income":
        quantity = Decimal("1.00")
    else:
        quantity = to_decimal(row.quantity)
    value = Decimal("0.00") if heading else to_decimal(row.value)
    if quantity < 0 or value < 0:
        raise HTTPException(400, "Quantity and value must be zero or more")
    if quantity > _MAX_AMOUNT or value > _MAX_AMOUNT:
        raise HTTPException(400, "Quantity or value is too large")
    group = None if heading else (row.group_label or "").strip()
    if group and len(group) > 80:
        raise HTTPException(400, "Group name is too long")
    return description, quantity, value, group or None, heading, section


def _same_group_spelling(rows: list[_LineRow]) -> list[_LineRow]:
    """Lines grouped under the same words, in one section, keep the first spelling."""
    seen: dict[tuple[str, str], str] = {}
    cleaned: list[_LineRow] = []
    for description, quantity, value, group, heading, section in rows:
        if group:
            group = seen.setdefault((section, group.casefold()), group)
        cleaned.append((description, quantity, value, group, heading, section))
    return cleaned


def _clean_income(source: str | None, amount: Decimal | None) -> tuple[str, Decimal | None]:
    kind = (source or "quotes").strip().lower()
    if kind not in ("quotes", "manual", "lines"):
        raise HTTPException(400, "Income comes from the quotes, a typed amount, or income lines")
    if amount is None:
        return kind, None
    value = to_decimal(amount)
    if value < 0:
        raise HTTPException(400, "Quoted amount must be zero or more")
    if value > _MAX_AMOUNT:
        raise HTTPException(400, "Quoted amount is too large")
    return kind, value


def _header(db: Session, profile_id: int, project_id: int) -> PracticeProjectBudget | None:
    return (
        db.query(PracticeProjectBudget)
        .filter(
            PracticeProjectBudget.user_profile_id == profile_id,
            PracticeProjectBudget.project_id == project_id,
        )
        .first()
    )


def _income(row: PracticeProjectBudget | None) -> tuple[str, Decimal | None]:
    if row is None:
        return "quotes", None
    amount = None if row.quoted_amount is None else to_decimal(row.quoted_amount)
    source = row.income_source if row.income_source in ("quotes", "manual", "lines") else "quotes"
    return source, amount


def _out(
    project_id: int,
    rows: list[PracticeProjectBudgetLine],
    income_source: str = "quotes",
    quoted_amount: Decimal | None = None,
) -> BudgetOut:
    lines: list[BudgetLineOut] = []
    cost = Decimal("0.00")
    income = Decimal("0.00")
    for row in rows:
        heading = bool(getattr(row, "is_heading", False))
        section = (getattr(row, "section", None) or "cost").strip().lower()
        if section not in ("cost", "income"):
            section = "cost"
        total = Decimal("0.00") if heading else line_total(to_decimal(row.quantity), to_decimal(row.value))
        if not heading:
            if section == "income":
                income += total
            else:
                cost += total
        lines.append(
            BudgetLineOut(
                id=row.id,
                sort_order=row.sort_order,
                description=row.description or "",
                quantity=to_decimal(row.quantity),
                value=to_decimal(row.value),
                line_total=total,
                group_label=row.group_label,
                is_heading=heading,
                section=section,
            )
        )
    return BudgetOut(
        project_id=project_id,
        lines=lines,
        projected_cost=to_decimal(cost),
        projected_income=to_decimal(income),
        income_source=income_source,
        quoted_amount=quoted_amount,
    )


def _lines(db: Session, profile_id: int, project_id: int) -> list[PracticeProjectBudgetLine]:
    return (
        db.query(PracticeProjectBudgetLine)
        .filter(
            PracticeProjectBudgetLine.user_profile_id == profile_id,
            PracticeProjectBudgetLine.project_id == project_id,
        )
        .order_by(PracticeProjectBudgetLine.sort_order.asc(), PracticeProjectBudgetLine.id.asc())
        .all()
    )


@router.get("/projects/{project_id}/budget", response_model=BudgetOut)
def get_project_budget(
    project_id: int,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    require_feature(db, profile_id, "projects")
    project = _project(db, profile_id, project_id)
    source, amount = _income(_header(db, profile_id, project.id))
    return _out(project.id, _lines(db, profile_id, project.id), source, amount)


@router.put("/projects/{project_id}/budget", response_model=BudgetOut)
def replace_project_budget(
    project_id: int,
    body: BudgetReplace,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    """Replace the project's budget lines and the quoted-income choice."""
    require_feature(db, profile_id, "projects")
    project = _project(db, profile_id, project_id)
    rows = body.lines or []
    cost_count = sum(1 for row in rows if _section_name(row) == "cost")
    income_count = len(rows) - cost_count
    if cost_count > _MAX_LINES:
        raise HTTPException(400, "A budget can have at most 200 cost lines")
    if income_count > _MAX_LINES:
        raise HTTPException(400, "Income can have at most 200 lines")
    source, quoted = _clean_income(body.income_source, body.quoted_amount)
    cleaned = _same_group_spelling([_clean_line(row) for row in rows])
    # Delete through the session so sync records each removed line.
    # A bulk delete skips that log, and the next sync copies the old lines back.
    existing = (
        db.query(PracticeProjectBudgetLine)
        .filter(
            PracticeProjectBudgetLine.user_profile_id == profile_id,
            PracticeProjectBudgetLine.project_id == project.id,
        )
        .all()
    )
    for row in existing:
        db.delete(row)
    now = datetime.utcnow()
    for index, (description, quantity, value, group, heading, section) in enumerate(cleaned):
        db.add(
            PracticeProjectBudgetLine(
                user_profile_id=profile_id,
                project_id=project.id,
                sort_order=index,
                description=description,
                quantity=quantity,
                value=value,
                group_label=group,
                is_heading=heading,
                section=section,
                created_at=now,
            )
        )
    header = _header(db, profile_id, project.id)
    if header is None:
        header = PracticeProjectBudget(
            user_profile_id=profile_id,
            project_id=project.id,
            income_source=source,
            quoted_amount=quoted,
        )
        db.add(header)
    else:
        header.income_source = source
        header.quoted_amount = quoted
    db.commit()
    return _out(project.id, _lines(db, profile_id, project.id), source, quoted)
