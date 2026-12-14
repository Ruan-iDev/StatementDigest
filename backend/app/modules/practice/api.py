"""Practice API — isolated from statement/ledger routes."""

from __future__ import annotations

import re
import uuid
from datetime import date, datetime
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, Response
from sqlalchemy import case, or_
from sqlalchemy.orm import Session, joinedload

from app.config import DATA_DIR, ensure_data_dirs
from app.database import get_db
from app.deps import get_active_profile, get_active_profile_id
from app.models import UserProfile
from app.modules.practice.manifest import MANIFEST
from app.modules.practice.commerce import (
    claim_client_invoices,
    filter_payment_invoice_ids,
    payment_invoice_ids,
    router as commerce_router,
    sync_payment_invoices,
)
from app.modules.practice.staff import router as staff_router
from app.modules.practice.admin_documents import router as admin_documents_router
from app.modules.practice.project_groups import ensure_group
from app.modules.practice.project_groups import router as project_groups_router
from app.modules.practice.budget import router as budget_router
from app.modules.practice.raw_cost import router as raw_cost_router
from app.modules.practice.costing import router as costing_router
from app.modules.practice.ledgers import get_practice_ledger, router as ledgers_router
from app.modules.practice.products import router as products_router
from app.modules.practice.templates import (
    _CLIENT_PREFIX,
    client_prefix_has_rejected_marks,
    normalize_client_invoice_prefix,
    router as templates_router,
    workspace_invoice_prefix,
)
from app.modules.practice.flags import get_or_create_settings, require_feature
from app.modules.practice.models import (
    DocumentKind,
    DocumentStatus,
    EntryType,
    PartyKind,
    PracticeCostingSheet,
    PracticeDocument,
    PracticeEntry,
    PracticeExpense,
    PracticeParty,
    PracticeProject,
    PracticeStaff,
    PracticeProduct,
    PracticeWage,
    ProjectStatus,
)
from app.modules.practice.overview import (
    build_workflow_overview,
    build_workflow_report,
    workflow_pl_detail,
    workflow_project_detail,
    workflow_supplier_detail,
)
from app.modules.practice.report_pdf import workflow_report_pdf
from app.services.letterhead import letterhead_from_profile
from app.modules.practice.templates import resolve_issuer
from app.modules.practice.schemas import (
    EntryCreate,
    EntryOut,
    EntryUpdate,
    FeatureFlagsOut,
    FeatureFlagsUpdate,
    PartyCreate,
    PartyOut,
    PartyUpdate,
    PracticeStatusOut,
    ProjectCreate,
    ProjectDetailOut,
    ProjectOut,
    ProjectSummaryOut,
    ProjectUpdate,
    WorkflowOverviewOut,
    WorkflowPlDetailOut,
    WorkflowReportOut,
)

router = APIRouter(prefix="/practice", tags=["practice"])
router.include_router(templates_router)
router.include_router(commerce_router)
router.include_router(staff_router)
router.include_router(products_router)
router.include_router(ledgers_router)
router.include_router(costing_router)
router.include_router(budget_router)
router.include_router(raw_cost_router)
router.include_router(admin_documents_router)
router.include_router(project_groups_router)

_PARTY_KINDS = {k.value for k in PartyKind}
_PROJECT_STATUSES = {s.value for s in ProjectStatus}
_USER_ENTRY_TYPES = {
    EntryType.NOTE.value,
    EntryType.TASK.value,
    EntryType.PAYMENT.value,
    EntryType.MEETING.value,
}
_DOCUMENT_LINK_TYPES = {
    EntryType.QUOTE.value,
    EntryType.INVOICE.value,
    EntryType.RFQ.value,
}
_ALL_ENTRY_TYPES = {e.value for e in EntryType}
_ALLOWED_LOGO = {".png", ".jpg", ".jpeg", ".webp"}
_MAX_LOGO = 3 * 1024 * 1024


def _apply_invoice_prefix(db: Session, profile_id: int, row: PracticeParty, data: dict) -> None:
    """Keep a client prefix on the party. Issued invoices are not rewritten."""
    if "invoice_prefix_override" not in data and "invoice_prefix" not in data:
        return
    if row.kind != PartyKind.CLIENT.value:
        raise HTTPException(400, "Invoice prefixes are for clients")
    override = (
        bool(data["invoice_prefix_override"])
        if "invoice_prefix_override" in data
        else bool(row.invoice_prefix_override)
    )
    raw = data["invoice_prefix"] if "invoice_prefix" in data else row.invoice_prefix
    if client_prefix_has_rejected_marks(None if raw is None else str(raw)):
        raise HTTPException(400, "Use letters and numbers only, for example SITE.")
    cleaned = normalize_client_invoice_prefix(None if raw is None else str(raw))
    if override:
        if len(cleaned) > 12:
            raise HTTPException(400, "Use at most 12 letters and numbers.")
        if not _CLIENT_PREFIX.fullmatch(cleaned):
            raise HTTPException(
                400, "Enter an invoice prefix of letters and numbers, for example SITE."
            )
        if cleaned == workspace_invoice_prefix(db, profile_id):
            raise HTTPException(
                400,
                "That prefix is already the workspace invoice sequence. Choose a different label.",
            )
        data["invoice_prefix_override"] = True
        data["invoice_prefix"] = cleaned
        return
    data["invoice_prefix_override"] = False
    if "invoice_prefix" in data:
        data["invoice_prefix"] = cleaned or None


def _party_out(row: PracticeParty) -> PartyOut:
    data = PartyOut.model_validate(row)
    data.has_logo = bool(getattr(row, "logo_path", None))
    return data


def _party_logo_file(rel: str | None) -> Path | None:
    if not rel or "practice_party_logos" not in rel.replace("\\", "/"):
        return None
    path = Path(rel)
    if not path.is_absolute():
        path = DATA_DIR / rel
    return path if path.is_file() else None


def _delete_party_logo(rel: str | None) -> None:
    path = _party_logo_file(rel)
    if not path:
        return
    try:
        path.unlink()
    except OSError:
        pass


def _clean_checklist(raw) -> list[dict]:
    if not raw:
        return []
    out: list[dict] = []
    for item in raw:
        if isinstance(item, dict):
            text = str(item.get("text") or "").strip()
            done = bool(item.get("done"))
            cid = str(item.get("id") or "").strip()
        else:
            text = str(getattr(item, "text", "") or "").strip()
            done = bool(getattr(item, "done", False))
            cid = str(getattr(item, "id", "") or "").strip()
        if not text:
            continue
        out.append({"id": cid or uuid.uuid4().hex[:12], "text": text[:240], "done": done})
        if len(out) >= 80:
            break
    return out


def _project_out(row: PracticeProject, entry_count: int = 0) -> ProjectOut:
    return ProjectOut(
        id=row.id,
        client_id=row.client_id,
        client_name=row.client.name if row.client else None,
        group_id=row.group_id,
        name=row.name,
        reference=row.reference,
        status=row.status,
        started_on=row.started_on,
        due_on=row.due_on,
        summary=row.summary,
        checklist=_clean_checklist(getattr(row, "checklist_json", None)),
        is_archived=row.is_archived,
        entry_count=entry_count,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def _get_party(db: Session, profile_id: int, party_id: int) -> PracticeParty:
    row = (
        db.query(PracticeParty)
        .filter(PracticeParty.id == party_id, PracticeParty.user_profile_id == profile_id)
        .first()
    )
    if not row:
        raise HTTPException(404, "Client or supplier not found")
    return row


def _get_project(db: Session, profile_id: int, project_id: int) -> PracticeProject:
    row = (
        db.query(PracticeProject)
        .filter(PracticeProject.id == project_id, PracticeProject.user_profile_id == profile_id)
        .first()
    )
    if not row:
        raise HTTPException(404, "Project not found")
    return row


def _assert_client(db: Session, profile_id: int, client_id: int | None) -> None:
    if client_id is None:
        return
    party = _get_party(db, profile_id, client_id)
    if party.kind != PartyKind.CLIENT.value:
        raise HTTPException(400, "Project client must be a client (debtor), not a supplier")


_TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


def _clean_time(value: str | None) -> str | None:
    raw = (value or "").strip()
    if not raw:
        return None
    if not _TIME_RE.match(raw):
        raise HTTPException(400, "Time must be HH:MM (24-hour)")
    return raw


def _add_entry(
    db: Session,
    profile_id: int,
    project_id: int,
    entry_type: str,
    title: str,
    body: str | None = None,
    amount=None,
    document_id: int | None = None,
    document_ids: list[int] | None = None,
    ledger_id: int | None = None,
    occurred_on: date | None = None,
    occurred_time: str | None = None,
    *,
    stamp_date: bool = True,
) -> PracticeEntry:
    ids = document_ids or ([document_id] if document_id is not None else None)
    first = ids[0] if ids else document_id
    row = PracticeEntry(
        user_profile_id=profile_id,
        project_id=project_id,
        entry_type=entry_type,
        title=title,
        body=body,
        amount=amount,
        document_id=first,
        document_ids=ids,
        ledger_id=ledger_id,
        occurred_on=(
            occurred_on
            if occurred_on is not None
            else (date.today() if stamp_date else None)
        ),
        occurred_time=occurred_time,
        created_at=datetime.utcnow(),
    )
    db.add(row)
    return row


def _invoices_on_project(
    db: Session,
    profile_id: int,
    project_id: int,
    ids: list[int],
    *,
    already_linked: list[int] | None = None,
) -> list[PracticeDocument]:
    if not ids:
        return []
    uniq: list[int] = []
    seen: set[int] = set()
    for invoice_id in ids:
        if invoice_id in seen:
            continue
        seen.add(invoice_id)
        uniq.append(invoice_id)
    rows = (
        db.query(PracticeDocument)
        .filter(
            PracticeDocument.id.in_(uniq),
            PracticeDocument.user_profile_id == profile_id,
            PracticeDocument.kind == DocumentKind.INVOICE.value,
        )
        .all()
    )
    project = _get_project(db, profile_id, project_id)
    by_id = {row.id: row for row in rows}
    on_project = {row.id for row in rows if row.project_id == project_id}
    claimable = {
        row.id
        for row in rows
        if project.client_id
        and row.project_id is None
        and row.party_id == project.client_id
        and row.status != DocumentStatus.VOID.value
    }
    chosen = filter_payment_invoice_ids(
        uniq,
        on_project=on_project,
        already_linked=set(already_linked or []),
        claimable=claimable,
    )
    missing = [invoice_id for invoice_id in chosen if invoice_id not in by_id]
    if missing:
        raise HTTPException(404, "Invoice not found on this project file")
    return [by_id[invoice_id] for invoice_id in chosen]


def _entry_count(db: Session, profile_id: int, project_id: int) -> int:
    return (
        db.query(PracticeEntry)
        .filter(
            PracticeEntry.user_profile_id == profile_id,
            PracticeEntry.project_id == project_id,
        )
        .count()
    )


@router.get("/status", response_model=PracticeStatusOut)
def practice_status(
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    def _count(model, *extra):
        q = db.query(model).filter(model.user_profile_id == profile_id, *extra)
        return q.count()

    return PracticeStatusOut(
        module=MANIFEST.id,
        version=MANIFEST.version,
        client_count=_count(
            PracticeParty,
            PracticeParty.kind == PartyKind.CLIENT.value,
            PracticeParty.is_archived.is_(False),
        ),
        supplier_count=_count(
            PracticeParty,
            PracticeParty.kind == PartyKind.SUPPLIER.value,
            PracticeParty.is_archived.is_(False),
        ),
        staff_count=_count(PracticeStaff, PracticeStaff.is_archived.is_(False)),
        product_count=_count(PracticeProduct, PracticeProduct.is_archived.is_(False)),
        project_count=_count(PracticeProject, PracticeProject.is_archived.is_(False)),
        open_project_count=_count(
            PracticeProject,
            PracticeProject.is_archived.is_(False),
            PracticeProject.status == ProjectStatus.OPEN.value,
        ),
        entry_count=_count(PracticeEntry),
        quote_count=_count(
            PracticeDocument,
            PracticeDocument.kind == DocumentKind.QUOTE.value,
            PracticeDocument.is_archived.is_(False),
        ),
        invoice_count=_count(
            PracticeDocument,
            PracticeDocument.kind == DocumentKind.INVOICE.value,
            PracticeDocument.is_archived.is_(False),
            PracticeDocument.status != DocumentStatus.VOID.value,
        ),
    )


@router.get("/overview", response_model=WorkflowOverviewOut)
def practice_overview(
    fy_start_year: int | None = Query(default=None),
    db: Session = Depends(get_db),
    profile: UserProfile = Depends(get_active_profile),
):
    return build_workflow_overview(db, profile, fy_start_year=fy_start_year)


@router.get("/reports", response_model=WorkflowReportOut)
def practice_reports(
    fy_start_year: int | None = Query(default=None),
    calendar_year: int | None = Query(default=None),
    db: Session = Depends(get_db),
    profile: UserProfile = Depends(get_active_profile),
):
    return build_workflow_report(
        db,
        profile,
        fy_start_year=fy_start_year,
        calendar_year=calendar_year,
    )


@router.get("/reports/pl-detail", response_model=WorkflowPlDetailOut)
def practice_reports_pl_detail(
    fy_start_year: int | None = Query(default=None),
    ledger_id: int | None = Query(default=None),
    unassigned: bool = Query(default=False),
    ledger_type: str = Query(pattern="^(income|expense)$"),
    month: str = Query(min_length=5, max_length=7),
    db: Session = Depends(get_db),
    profile: UserProfile = Depends(get_active_profile),
):
    if unassigned:
        wanted: int | None = None
    elif ledger_id is None:
        raise HTTPException(400, "Choose a ledger")
    else:
        wanted = ledger_id
    try:
        return workflow_pl_detail(
            db,
            profile,
            fy_start_year=fy_start_year,
            ledger_id=wanted,
            ledger_type=ledger_type,
            month=month,
        )
    except ValueError:
        raise HTTPException(400, "Choose a month in this financial year") from None


@router.get("/reports/supplier-detail", response_model=WorkflowPlDetailOut)
def practice_reports_supplier_detail(
    fy_start_year: int | None = Query(default=None),
    vendor: str = Query(default="", max_length=240),
    blank: bool = Query(default=False),
    all_vendors: bool = Query(default=False),
    month: str = Query(min_length=5, max_length=7),
    db: Session = Depends(get_db),
    profile: UserProfile = Depends(get_active_profile),
):
    try:
        return workflow_supplier_detail(
            db,
            profile,
            fy_start_year=fy_start_year,
            vendor=vendor,
            blank=blank,
            all_vendors=all_vendors,
            month=month,
        )
    except ValueError:
        raise HTTPException(400, "Choose a vendor and a month in this financial year") from None


@router.get("/reports/project-detail", response_model=WorkflowPlDetailOut)
def practice_reports_project_detail(
    calendar_year: int | None = Query(default=None),
    ledger_id: int | None = Query(default=None),
    unassigned: bool = Query(default=False),
    all_ledgers: bool = Query(default=False),
    ledger_type: str = Query(pattern="^(income|expense)$"),
    project: str = Query(min_length=1, max_length=20),
    db: Session = Depends(get_db),
    profile: UserProfile = Depends(get_active_profile),
):
    if all_ledgers or unassigned:
        wanted: int | None = None
    elif ledger_id is None:
        raise HTTPException(400, "Choose a ledger")
    else:
        wanted = ledger_id
    try:
        return workflow_project_detail(
            db,
            profile,
            calendar_year=calendar_year,
            ledger_id=wanted,
            ledger_type=ledger_type,
            project=project,
            all_ledgers=all_ledgers,
        )
    except ValueError:
        raise HTTPException(400, "Choose a project in this calendar year") from None


_REPORT_VIEWS = {"workflow", "ledgers", "pl", "projects", "suppliers"}


@router.get("/reports/pdf")
def practice_reports_pdf(
    view: str = Query(default="workflow"),
    fy_start_year: int | None = Query(default=None),
    calendar_year: int | None = Query(default=None),
    db: Session = Depends(get_db),
    profile: UserProfile = Depends(get_active_profile),
):
    require_feature(db, profile.id, "projects")
    if view not in _REPORT_VIEWS:
        raise HTTPException(400, "Unknown report")
    report = build_workflow_report(
        db,
        profile,
        fy_start_year=fy_start_year,
        calendar_year=calendar_year,
    )
    issuer = resolve_issuer(db, profile)
    company = (issuer.trading_name or issuer.name or profile.name or "").strip() or None
    pdf = workflow_report_pdf(
        report,
        view,
        company=company,
        letterhead=letterhead_from_profile(profile),
    )
    names = {
        "workflow": "workflow",
        "ledgers": "ledgers",
        "pl": "profit-and-loss",
        "projects": "by-project",
        "suppliers": "by-supplier",
    }
    return Response(
        content=pdf,
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="work-flow-{names[view]}.pdf"'},
    )


@router.get("/flags", response_model=FeatureFlagsOut)
def get_flags(
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    row = get_or_create_settings(db, profile_id)
    return FeatureFlagsOut(
        ledger_flow_enabled=row.ledger_flow_enabled,
        work_flow_enabled=row.work_flow_enabled,
        cabinet_flow_enabled=row.cabinet_flow_enabled,
        stone_flow_enabled=row.stone_flow_enabled,
    )


@router.patch("/flags", response_model=FeatureFlagsOut)
def update_flags(
    body: FeatureFlagsUpdate,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    row = get_or_create_settings(db, profile_id)
    data = body.model_dump(exclude_unset=True)
    for key, value in data.items():
        if value is not None:
            setattr(row, key, bool(value))
    row.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(row)
    return FeatureFlagsOut(
        ledger_flow_enabled=row.ledger_flow_enabled,
        work_flow_enabled=row.work_flow_enabled,
        cabinet_flow_enabled=row.cabinet_flow_enabled,
        stone_flow_enabled=row.stone_flow_enabled,
    )


@router.get("/parties", response_model=list[PartyOut])
def list_parties(
    kind: str | None = Query(default=None, pattern="^(client|supplier)$"),
    include_archived: bool = False,
    q: str | None = Query(default=None, description="Search name, contact, email, city, VAT"),
    limit: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    query = db.query(PracticeParty).filter(PracticeParty.user_profile_id == profile_id)
    if kind:
        query = query.filter(PracticeParty.kind == kind)
    if not include_archived:
        query = query.filter(PracticeParty.is_archived.is_(False))
    term = (q or "").strip()
    if term:
        like = f"%{term}%"
        query = query.filter(
            or_(
                PracticeParty.name.ilike(like),
                PracticeParty.trading_name.ilike(like),
                PracticeParty.contact_name.ilike(like),
                PracticeParty.email.ilike(like),
                PracticeParty.phone.ilike(like),
                PracticeParty.city.ilike(like),
                PracticeParty.vat_number.ilike(like),
                PracticeParty.business_registration_number.ilike(like),
            )
        )
    rows = query.order_by(PracticeParty.name.asc()).limit(limit).all()
    return [_party_out(r) for r in rows]


@router.post("/parties", response_model=PartyOut, status_code=201)
def create_party(
    body: PartyCreate,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    if body.kind not in _PARTY_KINDS:
        raise HTTPException(400, "kind must be client or supplier")
    party_type = (body.party_type or "individual").strip()
    if party_type not in ("individual", "business"):
        raise HTTPException(400, "party_type must be individual or business")
    row = PracticeParty(
        user_profile_id=profile_id,
        kind=body.kind,
        party_type=party_type,
        name=body.name.strip(),
        business_registration_number=body.business_registration_number,
        trading_name=body.trading_name,
        contact_name=body.contact_name,
        email=body.email,
        phone=body.phone,
        address_line1=body.address_line1,
        address_line2=body.address_line2,
        city=body.city,
        postal_code=body.postal_code,
        country=body.country or "South Africa",
        tax_number=body.tax_number,
        vat_number=body.vat_number,
        notes=body.notes,
    )
    prefix_data: dict = {}
    if body.invoice_prefix_override or (body.invoice_prefix or "").strip():
        prefix_data["invoice_prefix_override"] = bool(body.invoice_prefix_override)
        prefix_data["invoice_prefix"] = body.invoice_prefix
        _apply_invoice_prefix(db, profile_id, row, prefix_data)
        row.invoice_prefix_override = prefix_data["invoice_prefix_override"]
        row.invoice_prefix = prefix_data.get("invoice_prefix")
    db.add(row)
    db.commit()
    db.refresh(row)
    return _party_out(row)


@router.get("/parties/{party_id}", response_model=PartyOut)
def get_party(
    party_id: int,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    return _party_out(_get_party(db, profile_id, party_id))


@router.patch("/parties/{party_id}", response_model=PartyOut)
def update_party(
    party_id: int,
    body: PartyUpdate,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    row = _get_party(db, profile_id, party_id)
    data = body.model_dump(exclude_unset=True)
    if "party_type" in data and data["party_type"] is not None:
        if data["party_type"] not in ("individual", "business"):
            raise HTTPException(400, "party_type must be individual or business")
    if "name" in data and data["name"] is not None:
        data["name"] = data["name"].strip()
    _apply_invoice_prefix(db, profile_id, row, data)
    for key, value in data.items():
        setattr(row, key, value)
    row.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(row)
    return _party_out(row)


@router.get("/parties/{party_id}/logo")
def get_party_logo(
    party_id: int,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    row = _get_party(db, profile_id, party_id)
    path = _party_logo_file(row.logo_path)
    if not path:
        raise HTTPException(404, "No supplier logo yet")
    media = "image/png"
    suf = path.suffix.lower()
    if suf in (".jpg", ".jpeg"):
        media = "image/jpeg"
    elif suf == ".webp":
        media = "image/webp"
    return FileResponse(path, media_type=media, filename=path.name)


@router.post("/parties/{party_id}/logo", response_model=PartyOut)
async def upload_party_logo(
    party_id: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    row = _get_party(db, profile_id, party_id)
    if row.kind != PartyKind.SUPPLIER.value:
        raise HTTPException(400, "Logos are for suppliers")
    filename = file.filename or "logo.png"
    ext = Path(filename).suffix.lower()
    if ext not in _ALLOWED_LOGO:
        raise HTTPException(400, "Logo must be PNG, JPG, or WEBP")
    raw = await file.read()
    if not raw:
        raise HTTPException(400, "Empty file")
    if len(raw) > _MAX_LOGO:
        raise HTTPException(400, "Logo must be 3 MB or smaller")
    _delete_party_logo(row.logo_path)
    ensure_data_dirs()
    rel = f"practice_party_logos/{profile_id}_{row.id}_{datetime.utcnow().strftime('%H%M%S')}{ext}"
    dest = DATA_DIR / rel
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(raw)
    row.logo_path = rel
    row.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(row)
    return _party_out(row)


@router.delete("/parties/{party_id}/logo", response_model=PartyOut)
def delete_party_logo(
    party_id: int,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    row = _get_party(db, profile_id, party_id)
    _delete_party_logo(row.logo_path)
    row.logo_path = None
    row.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(row)
    return _party_out(row)


@router.get("/projects", response_model=list[ProjectOut])
def list_projects(
    include_archived: bool = False,
    client_id: int | None = None,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    q = db.query(PracticeProject).filter(PracticeProject.user_profile_id == profile_id)
    if not include_archived:
        q = q.filter(PracticeProject.is_archived.is_(False))
    if client_id is not None:
        q = q.filter(PracticeProject.client_id == client_id)
    rows = q.order_by(
        PracticeProject.reference.asc(),
        PracticeProject.name.asc(),
        PracticeProject.id.asc(),
    ).all()
    return [_project_out(r, _entry_count(db, profile_id, r.id)) for r in rows]


def project_summaries(db: Session, profile_id: int) -> list[ProjectSummaryOut]:
    """Current project rows only. The paper trail loads when a project is opened."""
    rows = (
        db.query(PracticeProject)
        .options(joinedload(PracticeProject.client))
        .filter(
            PracticeProject.user_profile_id == profile_id,
            PracticeProject.is_archived.is_(False),
        )
        .order_by(
            PracticeProject.reference.asc(),
            PracticeProject.name.asc(),
            PracticeProject.id.asc(),
        )
        .all()
    )
    return [
        ProjectSummaryOut(
            id=row.id,
            name=row.name,
            reference=row.reference,
            client_name=row.client.name if row.client else None,
            status=row.status,
            is_archived=row.is_archived,
            updated_at=row.updated_at,
        )
        for row in rows
    ]


@router.get("/projects/summary", response_model=list[ProjectSummaryOut])
def list_project_summaries(
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    return project_summaries(db, profile_id)


@router.post("/projects", response_model=ProjectDetailOut, status_code=201)
def create_project(
    body: ProjectCreate,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    require_feature(db, profile_id, "projects")
    status = (body.status or ProjectStatus.OPEN.value).strip()
    if status not in _PROJECT_STATUSES:
        raise HTTPException(400, "Invalid project status")
    _assert_client(db, profile_id, body.client_id)
    row = PracticeProject(
        user_profile_id=profile_id,
        client_id=body.client_id,
        name=body.name.strip(),
        reference=(body.reference or "").strip() or None,
        status=status,
        started_on=body.started_on,
        due_on=body.due_on,
        summary=body.summary,
        checklist_json=_clean_checklist(body.checklist),
    )
    db.add(row)
    db.flush()
    _add_entry(
        db, profile_id, row.id, EntryType.STATUS.value, "Project opened", stamp_date=False
    )
    db.commit()
    db.refresh(row)
    return get_project(row.id, db, profile_id)


@router.get("/projects/{project_id}", response_model=ProjectDetailOut)
def get_project(
    project_id: int,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    row = _get_project(db, profile_id, project_id)
    entries = (
        db.query(PracticeEntry)
        .filter(
            PracticeEntry.user_profile_id == profile_id,
            PracticeEntry.project_id == project_id,
        )
        .order_by(
            case(
                (
                    (PracticeEntry.entry_type == EntryType.STATUS.value)
                    & (PracticeEntry.title == "Project opened"),
                    0,
                ),
                else_=1,
            ),
            PracticeEntry.occurred_on.asc(),
            PracticeEntry.created_at.asc(),
            PracticeEntry.id.asc(),
        )
        .all()
    )
    base = _project_out(row, len(entries))
    return ProjectDetailOut(
        **base.model_dump(),
        entries=[EntryOut.model_validate(e) for e in entries],
    )


@router.patch("/projects/{project_id}", response_model=ProjectDetailOut)
def update_project(
    project_id: int,
    body: ProjectUpdate,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    require_feature(db, profile_id, "projects")
    row = _get_project(db, profile_id, project_id)
    data = body.model_dump(exclude_unset=True)
    if "status" in data and data["status"] is not None:
        if data["status"] not in _PROJECT_STATUSES:
            raise HTTPException(400, "Invalid project status")
    if "client_id" in data:
        _assert_client(db, profile_id, data["client_id"])
    if "group_id" in data:
        ensure_group(db, profile_id, data["group_id"])
    if "name" in data and data["name"] is not None:
        data["name"] = data["name"].strip()
    if "reference" in data and data["reference"] is not None:
        data["reference"] = data["reference"].strip() or None
    if "checklist" in data:
        data["checklist_json"] = _clean_checklist(data.pop("checklist"))

    old_status = row.status
    for key, value in data.items():
        setattr(row, key, value)
    row.updated_at = datetime.utcnow()

    if "status" in data and data["status"] and data["status"] != old_status:
        label = data["status"].replace("_", " ")
        _add_entry(db, profile_id, row.id, EntryType.STATUS.value, f"Status → {label}")

    db.commit()
    return get_project(project_id, db, profile_id)


@router.post("/projects/{project_id}/entries", response_model=EntryOut, status_code=201)
def add_entry(
    project_id: int,
    body: EntryCreate,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    require_feature(db, profile_id, "projects")
    project = _get_project(db, profile_id, project_id)
    entry_type = (body.entry_type or EntryType.NOTE.value).strip()
    if entry_type not in _ALL_ENTRY_TYPES:
        raise HTTPException(400, "Unknown entry type")
    if entry_type not in _USER_ENTRY_TYPES:
        raise HTTPException(
            400,
            "This add type is reserved for a later Practice slice (quotes, invoices, files).",
        )
    amount = body.amount
    document_id = body.document_id
    document_ids = list(body.document_ids or [])
    if entry_type == EntryType.MEETING.value:
        if not body.title.strip():
            raise HTTPException(400, "A meeting needs a title")
    if entry_type == EntryType.PAYMENT.value:
        if amount is None:
            raise HTTPException(400, "A received payment needs an amount")
        if document_id is not None and document_id not in document_ids:
            document_ids.insert(0, document_id)
        invoices = _invoices_on_project(db, profile_id, project_id, document_ids)
        claim_client_invoices(db, profile_id, project, invoices)
        # Keep tick order. Cash is applied to the first id, then the next.
        document_ids = [row.id for row in invoices]
        document_id = document_ids[0] if document_ids else None
        if body.ledger_id is not None:
            get_practice_ledger(db, profile_id, body.ledger_id)
    ledger_id = body.ledger_id if entry_type == EntryType.PAYMENT.value else None
    row = _add_entry(
        db,
        profile_id,
        project_id,
        entry_type,
        body.title.strip(),
        body.body,
        amount=amount,
        document_id=document_id,
        document_ids=document_ids or None,
        ledger_id=ledger_id,
        occurred_on=body.occurred_on,
        occurred_time=_clean_time(body.occurred_time),
    )
    db.flush()
    if entry_type == EntryType.PAYMENT.value:
        sync_payment_invoices(db, profile_id, document_ids)
    # Touch project so it sorts to the top of the library
    project = _get_project(db, profile_id, project_id)
    project.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(row)
    return EntryOut.model_validate(row)


@router.patch("/projects/{project_id}/entries/{entry_id}", response_model=EntryOut)
def update_entry(
    project_id: int,
    entry_id: int,
    body: EntryUpdate,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    require_feature(db, profile_id, "projects")
    project = _get_project(db, profile_id, project_id)
    row = (
        db.query(PracticeEntry)
        .filter(
            PracticeEntry.id == entry_id,
            PracticeEntry.project_id == project_id,
            PracticeEntry.user_profile_id == profile_id,
        )
        .first()
    )
    if not row:
        raise HTTPException(404, "Trail entry not found")
    if row.entry_type == EntryType.STATUS.value:
        raise HTTPException(400, "Status markers on the trail cannot be edited")
    if row.entry_type not in _USER_ENTRY_TYPES:
        raise HTTPException(400, "Open the quote or invoice to change it")
    data = body.model_dump(exclude_unset=True)
    if "title" in data and data["title"] is not None:
        data["title"] = data["title"].strip()
        if not data["title"]:
            raise HTTPException(400, "Title cannot be blank")
    if "occurred_time" in data:
        data["occurred_time"] = _clean_time(data["occurred_time"])
    if row.entry_type == EntryType.PAYMENT.value and "amount" in data and data["amount"] is None:
        raise HTTPException(400, "A received payment needs an amount")
    if row.entry_type == EntryType.PAYMENT.value and "ledger_id" in data and data["ledger_id"] is not None:
        get_practice_ledger(db, profile_id, data["ledger_id"])
    old_invoice_ids = payment_invoice_ids(row)
    if "document_ids" in data or "document_id" in data:
        ids = list(data.get("document_ids") or [])
        single = data.get("document_id", row.document_id)
        if single is not None and single not in ids:
            ids.insert(0, single)
        invoices = _invoices_on_project(
            db, profile_id, project_id, ids, already_linked=old_invoice_ids
        )
        claim_client_invoices(db, profile_id, project, invoices)
        ids = [inv.id for inv in invoices]
        data["document_ids"] = ids or None
        data["document_id"] = ids[0] if ids else None
    for key, value in data.items():
        setattr(row, key, value)
    if row.entry_type == EntryType.PAYMENT.value:
        db.flush()
        sync_payment_invoices(db, profile_id, old_invoice_ids + payment_invoice_ids(row))
    project = _get_project(db, profile_id, project_id)
    project.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(row)
    return EntryOut.model_validate(row)


@router.delete("/projects/{project_id}/entries/{entry_id}", status_code=204)
def delete_entry(
    project_id: int,
    entry_id: int,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    """Remove a paper-trail line. Linked wages and expenses are removed with it."""
    require_feature(db, profile_id, "projects")
    project = _get_project(db, profile_id, project_id)
    row = (
        db.query(PracticeEntry)
        .filter(
            PracticeEntry.id == entry_id,
            PracticeEntry.project_id == project_id,
            PracticeEntry.user_profile_id == profile_id,
        )
        .first()
    )
    if not row:
        raise HTTPException(404, "Trail entry not found")
    if row.entry_type == EntryType.STATUS.value and row.title == "Project opened":
        raise HTTPException(400, "The project-opened marker cannot be removed")
    if row.entry_type in (EntryType.QUOTE.value, EntryType.INVOICE.value):
        raise HTTPException(
            400, "Open the quote or invoice to void it. This trail line is only a link."
        )
    wage_id = row.wage_id
    expense_id = row.expense_id
    paired_expense_id = getattr(row, "paired_expense_id", None)
    travel_id = getattr(row, "travel_id", None)
    costing_id = getattr(row, "costing_id", None)
    payment_ids = payment_invoice_ids(row) if row.entry_type == EntryType.PAYMENT.value else []
    db.delete(row)
    db.flush()
    if costing_id:
        sheet = (
            db.query(PracticeCostingSheet)
            .filter(
                PracticeCostingSheet.id == costing_id,
                PracticeCostingSheet.user_profile_id == profile_id,
            )
            .first()
        )
        if sheet:
            db.delete(sheet)
    if payment_ids:
        sync_payment_invoices(db, profile_id, payment_ids)
    if wage_id:
        wage = (
            db.query(PracticeWage)
            .filter(PracticeWage.id == wage_id, PracticeWage.user_profile_id == profile_id)
            .first()
        )
        if wage:
            db.delete(wage)
    for linked_id in {expense_id, paired_expense_id}:
        if not linked_id:
            continue
        expense = (
            db.query(PracticeExpense)
            .filter(PracticeExpense.id == linked_id, PracticeExpense.user_profile_id == profile_id)
            .first()
        )
        if expense:
            db.delete(expense)
    if travel_id:
        from app.modules.practice.models import PracticeTravel

        travel = (
            db.query(PracticeTravel)
            .filter(PracticeTravel.id == travel_id, PracticeTravel.user_profile_id == profile_id)
            .first()
        )
        if travel:
            db.delete(travel)
    project.updated_at = datetime.utcnow()
    db.commit()
    return None


@router.post("/projects/{project_id}/entries/{entry_id}/delink", status_code=204)
def delink_entry(
    project_id: int,
    entry_id: int,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    """Take a quote, invoice, or RFQ off this paper trail. The document stays."""
    require_feature(db, profile_id, "projects")
    project = _get_project(db, profile_id, project_id)
    row = (
        db.query(PracticeEntry)
        .filter(
            PracticeEntry.id == entry_id,
            PracticeEntry.project_id == project_id,
            PracticeEntry.user_profile_id == profile_id,
        )
        .first()
    )
    if not row:
        raise HTTPException(404, "Trail entry not found")
    if row.entry_type not in _DOCUMENT_LINK_TYPES or not row.document_id:
        raise HTTPException(400, "Only a quote, invoice, or RFQ on the paper trail can be delinked")
    doc = (
        db.query(PracticeDocument)
        .filter(
            PracticeDocument.id == row.document_id,
            PracticeDocument.user_profile_id == profile_id,
        )
        .first()
    )
    if not doc:
        raise HTTPException(404, "Document not found")
    links = (
        db.query(PracticeEntry)
        .filter(
            PracticeEntry.user_profile_id == profile_id,
            PracticeEntry.project_id == project_id,
            PracticeEntry.document_id == doc.id,
            PracticeEntry.entry_type.in_(_DOCUMENT_LINK_TYPES),
        )
        .all()
    )
    for link in links:
        db.delete(link)
    if doc.project_id == project_id:
        doc.project_id = None
        doc.updated_at = datetime.utcnow()
    project.updated_at = datetime.utcnow()
    db.commit()
    return None
