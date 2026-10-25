"""Project costing sheets. Working paper on a project file, before the quote."""

from __future__ import annotations

import re
from datetime import date, datetime
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.deps import get_active_profile, get_active_profile_id
from app.models import UserProfile
from app.modules.cabinet.api import _priced_totals
from app.modules.cabinet.models import CabinetJob
from app.modules.practice.costing_math import (
    clean_rate_mode,
    is_pinned_type,
    jobcard_description,
    line_figures,
    line_list_label,
    match_group_label,
    pinned_rank,
)
from app.modules.practice.costing_pdf import costing_pdf_bytes
from app.modules.practice.flags import require_feature
from app.modules.practice.models import (
    EntryType,
    PracticeCostingLine,
    PracticeCostingSheet,
    PracticeEntry,
    PracticeProject,
    PracticeSettings,
)
from app.services.money import to_decimal
from app.modules.practice.schemas import (
    CostingCreate,
    CostingGroupOut,
    CostingJobIn,
    CostingLineIn,
    CostingLineOut,
    CostingSheetOut,
    CostingUpdate,
)
from app.modules.practice.templates import resolve_issuer, resolve_vat

router = APIRouter(tags=["practice"])

_NUMBER_RE = re.compile(r"(\d+)\s*$")


def _money_text(amount: Decimal) -> str:
    sign = "-" if amount < 0 else ""
    return f"{sign}R {abs(amount):,.2f}"


def _next_number(db: Session, profile_id: int) -> str:
    best = 0
    rows = (
        db.query(PracticeCostingSheet.number)
        .filter(PracticeCostingSheet.user_profile_id == profile_id)
        .all()
    )
    for (num,) in rows:
        match = _NUMBER_RE.search(num or "")
        if match:
            best = max(best, int(match.group(1)))
    return f"PCS-{best + 1:03d}"


def _project(db: Session, profile_id: int, project_id: int) -> PracticeProject:
    row = (
        db.query(PracticeProject)
        .filter(PracticeProject.id == project_id, PracticeProject.user_profile_id == profile_id)
        .first()
    )
    if not row:
        raise HTTPException(404, "Project not found")
    return row


def _sheet(db: Session, profile_id: int, sheet_id: int) -> PracticeCostingSheet:
    row = (
        db.query(PracticeCostingSheet)
        .options(joinedload(PracticeCostingSheet.lines), joinedload(PracticeCostingSheet.project))
        .filter(
            PracticeCostingSheet.id == sheet_id,
            PracticeCostingSheet.user_profile_id == profile_id,
        )
        .first()
    )
    if not row:
        raise HTTPException(404, "Costing sheet not found")
    return row


def _clean_lines(rows: list[CostingLineIn]) -> list[PracticeCostingLine]:
    seen: list[str] = []
    cleaned: list[PracticeCostingLine] = []
    for index, raw in enumerate(rows):
        line_type = " ".join((raw.line_type or "").split()) or "Material"
        if len(line_type) > 40:
            raise HTTPException(400, "Type is too long")
        description = (raw.description or "").replace("\r\n", "\n").replace("\r", "\n").strip()
        if len(description) > 2000:
            raise HTTPException(400, "Description is too long")
        try:
            _cost, _total, _profit = line_figures(raw.quantity, raw.rate, raw.markup_percent)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        quantity = to_decimal(raw.quantity)
        rate = to_decimal(raw.rate)
        markup = to_decimal(raw.markup_percent)
        pinned = is_pinned_type(line_type)
        label = None if pinned else match_group_label(raw.group_label, seen)
        if label and label not in seen:
            seen.append(label)
        if label and len(label) > 80:
            raise HTTPException(400, "Group label is too long")
        job_number = " ".join((raw.job_number or "").split()) or None
        cleaned.append(
            PracticeCostingLine(
                sort_order=index,
                line_type=line_type,
                description=description,
                quantity=quantity,
                rate=rate,
                markup_percent=markup,
                auto_group=True if pinned else bool(raw.auto_group),
                rate_mode=clean_rate_mode(line_type, raw.rate_mode),
                group_label=label,
                job_id=raw.job_id,
                job_number=job_number,
            )
        )
    _apply_project_labour(cleaned)
    return cleaned


def _apply_project_labour(lines: list[PracticeCostingLine]) -> None:
    """A project labour rate is the cost of every line that is not labour or traveling."""
    base = Decimal("0.00")
    for line in lines:
        if is_pinned_type(line.line_type):
            continue
        cost, _total, _profit = line_figures(line.quantity, line.rate, 0)
        base += cost
    for line in lines:
        if line.rate_mode == "project":
            line.quantity = Decimal("1.00")
            line.rate = base


def _sync_trail(db: Session, profile_id: int, sheet: PracticeCostingSheet, total: Decimal, profit: Decimal) -> None:
    entry = (
        db.query(PracticeEntry)
        .filter(
            PracticeEntry.user_profile_id == profile_id,
            PracticeEntry.costing_id == sheet.id,
        )
        .first()
    )
    if not entry:
        return
    entry.title = f"{sheet.number} · {sheet.title}"
    entry.body = f"Profit {_money_text(profit)}"
    entry.amount = total
    entry.occurred_on = sheet.occurred_on
    project = db.get(PracticeProject, sheet.project_id)
    if project:
        project.updated_at = datetime.utcnow()


def _out(sheet: PracticeCostingSheet) -> CostingSheetOut:
    figured: list[CostingLineOut] = []
    buckets: list[tuple[str | None, Decimal, Decimal, Decimal, int]] = []
    cost = Decimal("0.00")
    total = Decimal("0.00")
    profit = Decimal("0.00")
    for line in sorted(sheet.lines, key=lambda row: (row.sort_order, row.id or 0)):
        line_cost, line_total, line_profit = line_figures(line.quantity, line.rate, line.markup_percent)
        if is_pinned_type(line.line_type):
            line_profit = Decimal("0.00")
        figured.append(
            CostingLineOut(
                id=line.id,
                sort_order=line.sort_order,
                line_type=line.line_type,
                description=line.description,
                quantity=line.quantity,
                rate=line.rate,
                markup_percent=line.markup_percent,
                auto_group=bool(line.auto_group),
                rate_mode=line.rate_mode,
                group_label=line.group_label,
                job_id=line.job_id,
                job_number=line.job_number,
                cost=line_cost,
                total=line_total,
                profit=line_profit,
            )
        )
        buckets.append(
            (
                line_list_label(bool(line.auto_group), line.line_type, line.group_label),
                line_cost,
                line_total,
                line_profit,
                line.sort_order,
            )
        )
        cost += line_cost
        total += line_total
        profit += line_profit

    order: list[str | None] = []
    sums: dict[str | None, list[Decimal]] = {}
    first: dict[str | None, int] = {}
    for label, line_cost, line_total, line_profit, sort_order in buckets:
        if label not in sums:
            order.append(label)
            sums[label] = [Decimal("0.00"), Decimal("0.00"), Decimal("0.00")]
            first[label] = sort_order
        sums[label][0] += line_cost
        sums[label][1] += line_total
        sums[label][2] += line_profit
        first[label] = min(first[label], sort_order)
    named = [label for label in order if label]
    named.sort(
        key=lambda label: (
            (1, pinned_rank(label), first[label])
            if pinned_rank(label) is not None
            else (0, first[label], label or "")
        )
    )
    groups: list[CostingGroupOut] = []
    if None in sums:
        groups.append(
            CostingGroupOut(label=None, cost=sums[None][0], total=sums[None][1], profit=sums[None][2])
        )
    for label in named:
        groups.append(
            CostingGroupOut(label=label, cost=sums[label][0], total=sums[label][1], profit=sums[label][2])
        )
    project = sheet.project
    client_name = project.client.name if project and project.client else None
    return CostingSheetOut(
        id=sheet.id,
        project_id=sheet.project_id,
        project_name=project.name if project else None,
        client_id=project.client_id if project else None,
        client_name=client_name,
        number=sheet.number,
        title=sheet.title,
        notes=sheet.notes,
        occurred_on=sheet.occurred_on,
        lines=figured,
        groups=groups,
        cost=cost,
        total=total,
        profit=profit,
        created_at=sheet.created_at,
        updated_at=sheet.updated_at,
    )


def _replace_lines(sheet: PracticeCostingSheet, rows: list[CostingLineIn]) -> None:
    sheet.lines.clear()
    # Append only. Assigning line.sheet as well would add the row a second time
    # through the backref, and the paper-trail total would be doubled.
    for line in _clean_lines(rows):
        sheet.lines.append(line)


@router.post("/projects/{project_id}/costing", response_model=CostingSheetOut, status_code=201)
def create_costing_sheet(
    project_id: int,
    body: CostingCreate,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    require_feature(db, profile_id, "projects")
    project = _project(db, profile_id, project_id)
    title = " ".join((body.title or "").split()) or "Project costing"
    day = body.occurred_on or date.today()
    sheet = PracticeCostingSheet(
        user_profile_id=profile_id,
        project_id=project.id,
        number=_next_number(db, profile_id),
        title=title,
        occurred_on=day,
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add(sheet)
    db.flush()
    db.add(
        PracticeEntry(
            user_profile_id=profile_id,
            project_id=project.id,
            entry_type=EntryType.COSTING.value,
            title=f"{sheet.number} · {sheet.title}",
            body="Profit R 0.00",
            amount=Decimal("0.00"),
            costing_id=sheet.id,
            occurred_on=day,
            created_at=datetime.utcnow(),
        )
    )
    project.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(sheet)
    return _out(_sheet(db, profile_id, sheet.id))


@router.get("/costing/{sheet_id}", response_model=CostingSheetOut)
def get_costing_sheet(
    sheet_id: int,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    require_feature(db, profile_id, "projects")
    return _out(_sheet(db, profile_id, sheet_id))


@router.patch("/costing/{sheet_id}", response_model=CostingSheetOut)
def update_costing_sheet(
    sheet_id: int,
    body: CostingUpdate,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    require_feature(db, profile_id, "projects")
    sheet = _sheet(db, profile_id, sheet_id)
    data = body.model_dump(exclude_unset=True)
    if "title" in data and data["title"] is not None:
        title = " ".join(data["title"].split())
        if not title:
            raise HTTPException(400, "Title cannot be blank")
        sheet.title = title
    if "notes" in data:
        notes = (data["notes"] or "").strip()
        sheet.notes = notes or None
    if "occurred_on" in data:
        sheet.occurred_on = data["occurred_on"]
    if "lines" in data and data["lines"] is not None:
        _replace_lines(sheet, body.lines or [])
    sheet.updated_at = datetime.utcnow()
    db.flush()
    built = _out(sheet)
    _sync_trail(db, profile_id, sheet, built.total, built.profit)
    db.commit()
    return _out(_sheet(db, profile_id, sheet.id))


@router.post("/costing/{sheet_id}/jobcards", response_model=CostingSheetOut)
def add_costing_jobcard(
    sheet_id: int,
    body: CostingJobIn,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    """Add a Cabinet Flow jobcard. Its value is the rate. Quantity and markup stay editable."""
    require_feature(db, profile_id, "projects")
    sheet = _sheet(db, profile_id, sheet_id)
    if any(line.job_id == body.job_id for line in sheet.lines):
        raise HTTPException(
            400,
            "This jobcard is already on the sheet. Change the quantity for a repeat order.",
        )
    job = (
        db.query(CabinetJob)
        .options(joinedload(CabinetJob.lines))
        .filter(CabinetJob.id == body.job_id, CabinetJob.user_profile_id == profile_id)
        .first()
    )
    if not job:
        raise HTTPException(404, "Jobcard not found")
    settings = (
        db.query(PracticeSettings)
        .filter(PracticeSettings.user_profile_id == profile_id)
        .first()
    )
    vat_on, vat_rate = resolve_vat(settings)
    _ex, _vat, total = _priced_totals(db, profile_id, list(job.lines), vat_on, vat_rate)
    current = [
        CostingLineIn(
            line_type=line.line_type,
            description=line.description,
            quantity=line.quantity,
            rate=line.rate,
            markup_percent=line.markup_percent,
            auto_group=bool(line.auto_group),
            rate_mode=line.rate_mode,
            group_label=line.group_label,
            job_id=line.job_id,
            job_number=line.job_number,
        )
        for line in sorted(sheet.lines, key=lambda row: (row.sort_order, row.id or 0))
    ]
    current.append(
        CostingLineIn(
            line_type="JobCard",
            description=jobcard_description(job.number, job.job_reference),
            quantity=Decimal("1.00"),
            rate=total,
            markup_percent=Decimal("0.00"),
            job_id=job.id,
            job_number=job.number,
        )
    )
    _replace_lines(sheet, current)
    sheet.updated_at = datetime.utcnow()
    db.flush()
    built = _out(sheet)
    _sync_trail(db, profile_id, sheet, built.total, built.profit)
    db.commit()
    return _out(_sheet(db, profile_id, sheet.id))


@router.delete("/costing/{sheet_id}", status_code=204)
def delete_costing_sheet(
    sheet_id: int,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    require_feature(db, profile_id, "projects")
    sheet = _sheet(db, profile_id, sheet_id)
    entries = (
        db.query(PracticeEntry)
        .filter(
            PracticeEntry.user_profile_id == profile_id,
            PracticeEntry.costing_id == sheet.id,
        )
        .all()
    )
    for entry in entries:
        db.delete(entry)
    db.flush()
    project = db.get(PracticeProject, sheet.project_id)
    db.delete(sheet)
    if project:
        project.updated_at = datetime.utcnow()
    db.commit()
    return None


@router.get("/costing/{sheet_id}/pdf")
def costing_sheet_pdf(
    sheet_id: int,
    db: Session = Depends(get_db),
    profile: UserProfile = Depends(get_active_profile),
):
    require_feature(db, profile.id, "projects")
    sheet = _sheet(db, profile.id, sheet_id)
    issuer = resolve_issuer(db, profile)
    company = (issuer.trading_name or issuer.name or profile.name or "").strip() or None
    pdf = costing_pdf_bytes(_out(sheet), company=company)
    filename = f"{sheet.number}.pdf"
    return Response(
        content=pdf,
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="{filename}"'},
    )
