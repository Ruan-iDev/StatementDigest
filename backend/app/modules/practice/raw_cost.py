"""Project raw cost calculator: headings, supplier lines, markup, and profit.

Bill of materials lines add the markup on top. Labour and consumables lines
take a percent of the materials cost: 40% of 1,000 is 400, not 1,400.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import get_active_profile_id
from app.modules.practice.flags import require_feature
from app.modules.practice.models import PracticeProject, PracticeProjectRawCostLine
from app.modules.practice.schemas import (
    RawCostHeadingOut,
    RawCostLineIn,
    RawCostLineOut,
    RawCostOut,
    RawCostReplace,
)
from app.services.money import to_decimal

router = APIRouter(tags=["practice"])

_MAX_LINES = 200
_MAX_AMOUNT = Decimal("1000000000000")
_MAX_MARKUP = Decimal("1000")
_TWOPLACES = Decimal("0.01")
_HUNDRED = Decimal("100")
_MATERIALS = "materials"
_SHARE = "share"


@dataclass(frozen=True)
class _LineRow:
    description: str
    supplier: Decimal
    quantity: Decimal
    markup: Decimal
    group: str | None
    heading: bool
    section: str


def line_money(supplier_cost: Decimal, quantity: Decimal, markup_percent: Decimal) -> tuple[Decimal, Decimal, Decimal]:
    """Total cost, line total, and profit. Line total adds the markup percent. Profit is the difference."""
    cost = (supplier_cost * quantity).quantize(_TWOPLACES, rounding=ROUND_HALF_UP)
    total = (cost * (Decimal("1") + (markup_percent / _HUNDRED))).quantize(_TWOPLACES, rounding=ROUND_HALF_UP)
    profit = (total - cost).quantize(_TWOPLACES, rounding=ROUND_HALF_UP)
    return cost, total, profit


def share_money(materials_cost: Decimal, percent: Decimal) -> Decimal:
    """A percent of the materials cost. 40% of 1,000 is 400, not 1,400."""
    return (materials_cost * percent / _HUNDRED).quantize(_TWOPLACES, rounding=ROUND_HALF_UP)


def _project(db: Session, profile_id: int, project_id: int) -> PracticeProject:
    row = (
        db.query(PracticeProject)
        .filter(PracticeProject.id == project_id, PracticeProject.user_profile_id == profile_id)
        .first()
    )
    if not row:
        raise HTTPException(404, "Project not found")
    return row


def _markup(row: RawCostLineIn) -> Decimal:
    markup = to_decimal(row.markup_percent)
    if markup < 0:
        raise HTTPException(400, "Supplier cost, quantity, and markup must be zero or more")
    if markup > _MAX_MARKUP:
        raise HTTPException(400, "Supplier cost, quantity, or markup is too large")
    return markup


def _clean_line(row: RawCostLineIn) -> _LineRow:
    description = (row.description or "").strip()
    if len(description) > 240:
        raise HTTPException(400, "Line name is too long")
    section = (row.section or _MATERIALS).strip().lower()
    if section not in (_MATERIALS, _SHARE):
        raise HTTPException(400, "Line section is not recognised")
    heading = bool(row.is_heading)
    if heading and len(description) > 80:
        raise HTTPException(400, "Heading is too long")
    if heading:
        return _LineRow(description, Decimal("0.00"), Decimal("0.00"), Decimal("0.00"), None, True, _MATERIALS)
    if section == _SHARE:
        return _LineRow(description, Decimal("0.00"), Decimal("0.00"), _markup(row), None, False, _SHARE)
    supplier = to_decimal(row.supplier_cost)
    quantity = to_decimal(row.quantity)
    markup = _markup(row)
    if supplier < 0 or quantity < 0:
        raise HTTPException(400, "Supplier cost, quantity, and markup must be zero or more")
    if supplier > _MAX_AMOUNT or quantity > _MAX_AMOUNT:
        raise HTTPException(400, "Supplier cost, quantity, or markup is too large")
    group = (row.group_label or "").strip()
    if group and len(group) > 80:
        raise HTTPException(400, "Heading is too long")
    return _LineRow(description, supplier, quantity, markup, group or None, False, _MATERIALS)


def _same_group_spelling(rows: list[_LineRow]) -> list[_LineRow]:
    """Lines under the same heading words keep the first spelling."""
    seen: dict[str, str] = {}
    cleaned: list[_LineRow] = []
    for row in rows:
        group = row.group
        if group:
            group = seen.setdefault(group.casefold(), group)
            row = _LineRow(row.description, row.supplier, row.quantity, row.markup, group, row.heading, row.section)
        cleaned.append(row)
    return cleaned


def _lines(db: Session, profile_id: int, project_id: int) -> list[PracticeProjectRawCostLine]:
    return (
        db.query(PracticeProjectRawCostLine)
        .filter(
            PracticeProjectRawCostLine.user_profile_id == profile_id,
            PracticeProjectRawCostLine.project_id == project_id,
        )
        .order_by(PracticeProjectRawCostLine.sort_order.asc(), PracticeProjectRawCostLine.id.asc())
        .all()
    )


def _out(project_id: int, rows: list[PracticeProjectRawCostLine]) -> RawCostOut:
    lines: list[RawCostLineOut] = []
    headings: list[RawCostHeadingOut] = []
    cost = Decimal("0.00")
    total = Decimal("0.00")
    profit = Decimal("0.00")
    open_name: str | None = None
    open_cost = Decimal("0.00")
    open_total = Decimal("0.00")
    open_profit = Decimal("0.00")
    loose_cost = Decimal("0.00")
    loose_total = Decimal("0.00")
    loose_profit = Decimal("0.00")
    loose = False

    def close_heading() -> None:
        nonlocal open_name, open_cost, open_total, open_profit
        if open_name is None:
            return
        headings.append(
            RawCostHeadingOut(
                name=open_name or "Heading",
                total_cost=open_cost,
                line_total=open_total,
                profit=open_profit,
            )
        )
        open_name = None
        open_cost = Decimal("0.00")
        open_total = Decimal("0.00")
        open_profit = Decimal("0.00")

    share_rows: list[PracticeProjectRawCostLine] = []
    for row in rows:
        if (row.section or _MATERIALS) == _SHARE and not row.is_heading:
            share_rows.append(row)
            continue
        heading = bool(row.is_heading)
        if heading:
            close_heading()
            open_name = (row.description or "").strip()
            lines.append(
                RawCostLineOut(
                    id=row.id,
                    sort_order=row.sort_order,
                    description=row.description or "",
                    supplier_cost=Decimal("0.00"),
                    quantity=Decimal("0.00"),
                    markup_percent=Decimal("0.00"),
                    total_cost=Decimal("0.00"),
                    line_total=Decimal("0.00"),
                    profit=Decimal("0.00"),
                    group_label=None,
                    is_heading=True,
                    section=_MATERIALS,
                )
            )
            continue
        line_cost, line_total, line_profit = line_money(
            to_decimal(row.supplier_cost),
            to_decimal(row.quantity),
            to_decimal(row.markup_percent),
        )
        group = (row.group_label or "").strip()
        unnamed = open_name == "" and group in ("", "\u200b")
        named = bool(open_name) and group.casefold() == open_name.casefold()
        if open_name is not None and (unnamed or named):
            open_cost += line_cost
            open_total += line_total
            open_profit += line_profit
        else:
            close_heading()
            loose = True
            loose_cost += line_cost
            loose_total += line_total
            loose_profit += line_profit
        cost += line_cost
        total += line_total
        profit += line_profit
        lines.append(
            RawCostLineOut(
                id=row.id,
                sort_order=row.sort_order,
                description=row.description or "",
                supplier_cost=to_decimal(row.supplier_cost),
                quantity=to_decimal(row.quantity),
                markup_percent=to_decimal(row.markup_percent),
                total_cost=line_cost,
                line_total=line_total,
                profit=line_profit,
                group_label=row.group_label,
                is_heading=False,
                section=_MATERIALS,
            )
        )
    close_heading()
    if loose:
        headings.append(
            RawCostHeadingOut(
                name="Other",
                total_cost=loose_cost,
                line_total=loose_total,
                profit=loose_profit,
            )
        )
    materials_cost = to_decimal(cost)
    for row in share_rows:
        percent = to_decimal(row.markup_percent)
        amount = share_money(materials_cost, percent)
        total += amount
        profit += amount
        lines.append(
            RawCostLineOut(
                id=row.id,
                sort_order=row.sort_order,
                description=row.description or "",
                supplier_cost=Decimal("0.00"),
                quantity=Decimal("0.00"),
                markup_percent=percent,
                total_cost=Decimal("0.00"),
                line_total=amount,
                profit=amount,
                group_label=None,
                is_heading=False,
                section=_SHARE,
            )
        )
    return RawCostOut(
        project_id=project_id,
        lines=lines,
        headings=headings,
        materials_cost=materials_cost,
        total_cost=materials_cost,
        line_total=to_decimal(total),
        profit=to_decimal(profit),
    )


@router.get("/projects/{project_id}/raw-cost", response_model=RawCostOut)
def get_project_raw_cost(
    project_id: int,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    require_feature(db, profile_id, "projects")
    project = _project(db, profile_id, project_id)
    return _out(project.id, _lines(db, profile_id, project.id))


@router.put("/projects/{project_id}/raw-cost", response_model=RawCostOut)
def replace_project_raw_cost(
    project_id: int,
    body: RawCostReplace,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    """Replace the project's raw cost lines."""
    require_feature(db, profile_id, "projects")
    project = _project(db, profile_id, project_id)
    rows = body.lines or []
    if len(rows) > _MAX_LINES:
        raise HTTPException(400, "A raw cost sheet can have at most 200 lines")
    cleaned = _same_group_spelling([_clean_line(row) for row in rows])
    existing = (
        db.query(PracticeProjectRawCostLine)
        .filter(
            PracticeProjectRawCostLine.user_profile_id == profile_id,
            PracticeProjectRawCostLine.project_id == project.id,
        )
        .all()
    )
    for row in existing:
        db.delete(row)
    now = datetime.utcnow()
    for index, row in enumerate(cleaned):
        db.add(
            PracticeProjectRawCostLine(
                user_profile_id=profile_id,
                project_id=project.id,
                sort_order=index,
                description=row.description,
                supplier_cost=row.supplier,
                quantity=row.quantity,
                markup_percent=row.markup,
                group_label=row.group,
                is_heading=row.heading,
                section=row.section,
                created_at=now,
            )
        )
    db.commit()
    return _out(project.id, _lines(db, profile_id, project.id))
