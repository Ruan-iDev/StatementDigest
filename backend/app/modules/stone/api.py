"""Stone Flow jobcards. Clients are Work Flow parties."""

from __future__ import annotations

import re
from copy import deepcopy
from datetime import datetime
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.orm import Session, joinedload
from sqlalchemy.orm.attributes import flag_modified

from app.database import get_db
from app.deps import get_active_profile_id
from app.modules.cabinet.api import _replace_lines, labour_preview as cabinet_labour_preview
from app.modules.cabinet.nest_plan import clean_nest_plan, plan_out
from app.modules.cabinet.pricing import CatalogProduct, PriceError, PriceLine, price_lines
from app.modules.cabinet.schemas import JobLineIn as CabinetJobLineIn
from app.modules.cabinet.models import CabinetOptimizerSettings
from app.modules.cabinet.schemas import (
    LabourPreviewIn,
    NestPlan,
    OptimizerSettingsIn,
    OptimizerSettingsOut,
    trim_side_mm,
    PricingIn,
    PricingOut,
    PricingPieceOut,
    PricingRowOut,
)
from app.modules.practice.flags import get_or_create_settings
from app.modules.practice.models import PartyKind, PracticeParty, PracticeProduct
from app.modules.practice.templates import resolve_vat
from app.modules.stone.models import StoneJob, StoneJobLine, StoneOptimizerSettings
from app.modules.stone.schemas import JobCreate, JobLineIn, JobLineOut, JobOut, JobUpdate
from app.services.money import to_decimal

router = APIRouter(prefix="/stone", tags=["stone"])

ZERO = Decimal("0.00")


def _client(db: Session, profile_id: int, party_id: int) -> PracticeParty:
    row = (
        db.query(PracticeParty)
        .filter(PracticeParty.id == party_id, PracticeParty.user_profile_id == profile_id)
        .first()
    )
    if not row or row.kind != PartyKind.CLIENT.value:
        raise HTTPException(404, "Client not found")
    return row


def _next_number(db: Session, profile_id: int) -> str:
    rows = db.query(StoneJob.number).filter(StoneJob.user_profile_id == profile_id).all()
    max_n = 0
    for (num,) in rows:
        match = re.match(r"^SJ-(\d+)$", (num or "").strip().upper())
        if match:
            max_n = max(max_n, int(match.group(1)))
    return f"SJ-{max_n + 1:03d}"


def _number_key(number: str) -> tuple[int, int | str]:
    match = re.match(r"^SJ-(\d+)$", (number or "").strip().upper())
    if match:
        return (0, int(match.group(1)))
    return (1, number or "")


def _load(db: Session, profile_id: int, job_id: int) -> StoneJob:
    row = (
        db.query(StoneJob)
        .options(joinedload(StoneJob.lines))
        .filter(StoneJob.id == job_id, StoneJob.user_profile_id == profile_id)
        .first()
    )
    if not row:
        raise HTTPException(404, "Jobcard not found")
    return row


def _line_out(line: StoneJobLine) -> JobLineOut:
    return JobLineOut(
        id=line.id,
        product_id=line.product_id,
        sort_order=0 if line.sort_order is None else line.sort_order,
        quantity=line.quantity,
        name=line.name,
        family=line.family,
        group_name=line.group_name,
        length_mm=line.length_mm,
        width_mm=line.width_mm,
        source_product_id=line.source_product_id,
        detail=line.detail,
        notes=(line.notes or "").strip() or None,
        bundle_path=line.bundle_path if isinstance(line.bundle_path, list) else None,
        unit_price=line.unit_price,
        vat_rate=line.vat_rate,
        line_ex_vat=line.line_ex_vat,
        vat_amount=line.vat_amount,
        line_total=line.line_total,
    )


def _stored_line(line, order: int) -> StoneJobLine:
    return StoneJobLine(
        product_id=line.product_id,
        sort_order=order,
        quantity=line.quantity,
        name=line.name,
        family=line.family,
        group_name=line.group_name,
        length_mm=line.length_mm,
        width_mm=line.width_mm,
        source_product_id=line.source_product_id,
        detail=line.detail,
        notes=line.notes,
        bundle_path=line.bundle_path if isinstance(line.bundle_path, list) else None,
        unit_price=line.unit_price,
        vat_rate=line.vat_rate,
        line_ex_vat=line.line_ex_vat,
        vat_amount=line.vat_amount,
        line_total=line.line_total,
    )


def _catalog(product: PracticeProduct) -> CatalogProduct:
    return CatalogProduct(
        id=product.id,
        name=product.name,
        family=product.family or "quantitative",
        price_basis=product.price_basis,
        cut_and_edge=bool(product.cut_and_edge),
        max_length_mm=product.max_length_mm,
        max_width_mm=product.max_width_mm,
        retail_price=product.retail_price,
        archived=bool(product.is_archived),
    )


def _price_line(raw: StoneJobLine | JobLineIn) -> PriceLine:
    return PriceLine(
        product_id=int(raw.product_id or 0),
        quantity=to_decimal(raw.quantity),
        length_mm=to_decimal(raw.length_mm) if raw.length_mm is not None else None,
        width_mm=to_decimal(raw.width_mm) if raw.width_mm is not None else None,
    )


def _catalogs(db: Session, profile_id: int, product_ids: set[int]) -> dict[int, CatalogProduct]:
    if not product_ids:
        return {}
    rows = (
        db.query(PracticeProduct)
        .filter(PracticeProduct.user_profile_id == profile_id, PracticeProduct.id.in_(product_ids))
        .all()
    )
    return {row.id: _catalog(row) for row in rows}


def _priced_totals(db: Session, profile_id: int, lines: list[StoneJobLine], vat_on: bool, vat_rate: Decimal):
    usable = [line for line in lines if line.product_id]
    if not usable:
        return ZERO, ZERO, ZERO
    try:
        _rows, ex, vat, total = price_lines(
            [_price_line(line) for line in usable],
            _catalogs(db, profile_id, {int(line.product_id) for line in usable}),
            vat_on,
            vat_rate,
            strict=False,
        )
        return ex, vat, total
    except PriceError:
        ex = sum((line.line_ex_vat for line in lines), Decimal("0.00"))
        vat = sum((line.vat_amount for line in lines), Decimal("0.00"))
        return ex.quantize(Decimal("0.01")), vat.quantize(Decimal("0.01")), (ex + vat).quantize(Decimal("0.01"))


def _present(db: Session, profile_id: int, row: StoneJob) -> JobOut:
    client = _client(db, profile_id, row.party_id)
    settings = get_or_create_settings(db, profile_id)
    vat_on, vat_rate = resolve_vat(settings)
    ex, vat, total = _priced_totals(db, profile_id, list(row.lines), vat_on, vat_rate)
    return JobOut(
        id=row.id,
        number=row.number,
        party_id=row.party_id,
        client_name=client.name,
        job_reference=row.job_reference,
        vat_enabled=vat_on,
        vat_rate=vat_rate if vat_on else Decimal("0"),
        lines=[_line_out(line) for line in row.lines],
        nest_plan=plan_out(row.nest_plan),
        ex_vat=ex,
        vat=vat,
        total=total,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


@router.get("/jobs", response_model=list[JobOut])
def list_jobs(
    party_id: int | None = Query(default=None),
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    query = db.query(StoneJob).options(joinedload(StoneJob.lines)).filter(StoneJob.user_profile_id == profile_id)
    if party_id is not None:
        query = query.filter(StoneJob.party_id == party_id)
    rows = query.all()
    rows.sort(key=lambda row: _number_key(row.number))
    return [_present(db, profile_id, row) for row in rows]


@router.post("/jobs", response_model=JobOut, status_code=201)
def create_job(
    body: JobCreate,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    _client(db, profile_id, body.party_id)
    row = StoneJob(
        user_profile_id=profile_id,
        number=_next_number(db, profile_id),
        party_id=body.party_id,
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add(row)
    db.commit()
    return _present(db, profile_id, _load(db, profile_id, row.id))


@router.get("/jobs/{job_id}", response_model=JobOut)
def get_job(
    job_id: int,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    return _present(db, profile_id, _load(db, profile_id, job_id))


@router.patch("/jobs/{job_id}", response_model=JobOut)
def update_job(
    job_id: int,
    body: JobUpdate,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    row = _load(db, profile_id, job_id)
    data = body.model_dump(exclude_unset=True)
    if "party_id" in data and data["party_id"] is not None:
        _client(db, profile_id, data["party_id"])
        row.party_id = data["party_id"]
    if "job_reference" in data:
        ref = (data["job_reference"] or "").strip()
        row.job_reference = ref or None
    if "lines" in data and body.lines is not None:
        settings = get_or_create_settings(db, profile_id)
        vat_on, vat_rate = resolve_vat(settings)
        raws = [
            CabinetJobLineIn(
                product_id=raw.product_id,
                quantity=raw.quantity,
                length_mm=raw.length_mm,
                width_mm=raw.width_mm,
                source_product_id=raw.source_product_id,
                bundle_path=raw.bundle_path,
                notes=raw.notes,
            )
            for raw in body.lines
        ]
        merged = _replace_lines(db, profile_id, raws, bool(body.arrange), vat_on, vat_rate)
        row.lines.clear()
        for index, line in enumerate(merged):
            row.lines.append(_stored_line(line, index))
    row.updated_at = datetime.utcnow()
    db.commit()
    return _present(db, profile_id, _load(db, profile_id, row.id))


@router.put("/jobs/{job_id}/nest-plan", response_model=NestPlan)
def save_nest_plan(
    job_id: int,
    body: NestPlan,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    row = _load(db, profile_id, job_id)
    cleaned = clean_nest_plan(body)
    row.nest_plan = cleaned
    flag_modified(row, "nest_plan")
    row.updated_at = datetime.utcnow()
    db.commit()
    return plan_out(cleaned)


@router.post("/jobs/{job_id}/duplicate", response_model=JobOut, status_code=201)
def duplicate_job(
    job_id: int,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    source = _load(db, profile_id, job_id)
    copy = StoneJob(
        user_profile_id=profile_id,
        number=_next_number(db, profile_id),
        party_id=source.party_id,
        job_reference=source.job_reference,
        nest_plan=deepcopy(source.nest_plan) if isinstance(source.nest_plan, dict) else None,
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add(copy)
    db.flush()
    for line in source.lines:
        copy.lines.append(
            StoneJobLine(
                product_id=line.product_id,
                sort_order=line.sort_order,
                quantity=line.quantity,
                name=line.name,
                family=line.family,
                group_name=line.group_name,
                length_mm=line.length_mm,
                width_mm=line.width_mm,
                source_product_id=line.source_product_id,
                detail=line.detail,
                notes=line.notes,
                bundle_path=line.bundle_path if isinstance(line.bundle_path, list) else None,
                unit_price=line.unit_price,
                vat_rate=line.vat_rate,
                line_ex_vat=line.line_ex_vat,
                vat_amount=line.vat_amount,
                line_total=line.line_total,
            )
        )
    db.commit()
    return _present(db, profile_id, _load(db, profile_id, copy.id))


@router.delete("/jobs/{job_id}", status_code=204)
def delete_job(
    job_id: int,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    row = _load(db, profile_id, job_id)
    db.delete(row)
    db.commit()
    return Response(status_code=204)


@router.post("/jobs/labour-preview", response_model=list[JobLineOut])
def labour_preview(
    body: LabourPreviewIn,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    return cabinet_labour_preview(body, db, profile_id)


@router.post("/jobs/pricing", response_model=PricingOut)
def pricing_preview(
    body: PricingIn,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    settings = get_or_create_settings(db, profile_id)
    vat_on, vat_rate = resolve_vat(settings)
    raws = [raw for raw in body.lines if raw.product_id]
    try:
        rows, ex, vat, total = price_lines(
            [
                PriceLine(
                    product_id=raw.product_id,
                    quantity=to_decimal(raw.quantity),
                    length_mm=to_decimal(raw.length_mm) if raw.length_mm is not None else None,
                    width_mm=to_decimal(raw.width_mm) if raw.width_mm is not None else None,
                    source_product_id=raw.source_product_id,
                    detail=raw.detail,
                    unit_price=to_decimal(raw.unit_price) if raw.unit_price is not None else None,
                    name=raw.name,
                    family=raw.family,
                )
                for raw in raws
            ],
            _catalogs(db, profile_id, {raw.product_id for raw in raws}),
            vat_on,
            vat_rate,
            strict=True,
        )
    except PriceError as exc:
        raise HTTPException(400, exc.message) from exc
    return PricingOut(
        rows=[
            PricingRowOut(
                product_id=row.product_id,
                name=row.name,
                family=row.family,
                detail=row.detail,
                quantity=row.quantity,
                unit_label=row.unit_label,
                unit_price=row.unit_price,
                line_ex_vat=row.line_ex_vat,
                vat_amount=row.vat_amount,
                line_total=row.line_total,
                pieces=[
                    PricingPieceOut(
                        quantity=piece.quantity,
                        length_mm=piece.length_mm,
                        width_mm=piece.width_mm,
                    )
                    for piece in row.pieces
                ],
            )
            for row in rows
        ],
        ex_vat=ex,
        vat=vat,
        total=total,
    )


def _optimizer_out(row: StoneOptimizerSettings) -> OptimizerSettingsOut:
    stages = 2 if int(row.max_stages or 3) == 2 else 3
    return OptimizerSettingsOut(
        blade_mm=Decimal(row.blade_mm or 0),
        trim_length_1_mm=trim_side_mm(row, "trim_length_1_mm"),
        trim_length_2_mm=trim_side_mm(row, "trim_length_2_mm"),
        trim_width_1_mm=trim_side_mm(row, "trim_width_1_mm"),
        trim_width_2_mm=trim_side_mm(row, "trim_width_2_mm"),
        max_stages=stages,
    )


def _seed_trim(cabinet: CabinetOptimizerSettings | None, name: str) -> Decimal:
    if cabinet is None:
        return Decimal("10")
    return trim_side_mm(cabinet, name)


def _optimizer_row(db: Session, profile_id: int) -> StoneOptimizerSettings:
    row = (
        db.query(StoneOptimizerSettings)
        .filter(StoneOptimizerSettings.user_profile_id == profile_id)
        .first()
    )
    if row:
        return row
    cabinet = (
        db.query(CabinetOptimizerSettings)
        .filter(CabinetOptimizerSettings.user_profile_id == profile_id)
        .first()
    )
    row = StoneOptimizerSettings(
        user_profile_id=profile_id,
        blade_mm=cabinet.blade_mm if cabinet else Decimal("3.2"),
        trim_mm=cabinet.trim_mm if cabinet else Decimal("10"),
        trim_length_1_mm=_seed_trim(cabinet, "trim_length_1_mm"),
        trim_length_2_mm=_seed_trim(cabinet, "trim_length_2_mm"),
        trim_width_1_mm=_seed_trim(cabinet, "trim_width_1_mm"),
        trim_width_2_mm=_seed_trim(cabinet, "trim_width_2_mm"),
        max_stages=int(cabinet.max_stages) if cabinet else 3,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


@router.get("/optimizer-settings", response_model=OptimizerSettingsOut)
def read_optimizer_settings(
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    return _optimizer_out(_optimizer_row(db, profile_id))


@router.put("/optimizer-settings", response_model=OptimizerSettingsOut)
def save_optimizer_settings(
    body: OptimizerSettingsIn,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    row = _optimizer_row(db, profile_id)
    row.blade_mm = Decimal(body.blade_mm).quantize(Decimal("0.1"))
    row.trim_length_1_mm = Decimal(body.trim_length_1_mm).quantize(Decimal("0.1"))
    row.trim_length_2_mm = Decimal(body.trim_length_2_mm).quantize(Decimal("0.1"))
    row.trim_width_1_mm = Decimal(body.trim_width_1_mm).quantize(Decimal("0.1"))
    row.trim_width_2_mm = Decimal(body.trim_width_2_mm).quantize(Decimal("0.1"))
    row.max_stages = 2 if body.max_stages == 2 else 3
    db.commit()
    db.refresh(row)
    return _optimizer_out(row)
