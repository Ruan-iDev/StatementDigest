"""Quotes, invoices, expenses, and the project statement. Independent features."""

from __future__ import annotations

import json
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, Response
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.deps import get_active_profile, get_active_profile_id
from app.models import UserProfile
from app.modules.practice.flags import get_or_create_settings, require_feature
from app.modules.practice.ledgers import get_practice_ledger
from app.modules.practice.refunds import assert_refund_staff, merge_refund, resolve_refund
from app.modules.practice.templates import (
    bank_dict,
    get_or_create_template,
    peek_document_number,
    resolve_issuer,
    resolve_logo_path,
    resolve_vat,
    take_document_number,
)
from app.modules.practice.models import (
    DocumentKind,
    DocumentStatus,
    EntryType,
    PartyKind,
    PracticeDocument,
    PracticeDocumentLine,
    PracticeEntry,
    PracticeExpense,
    PracticeLedger,
    PracticeParty,
    PracticeProject,
    PracticeStaff,
    PracticeTravel,
    PracticeWage,
)
from app.modules.practice.schemas import (
    AddressCard,
    DocumentBatchIn,
    DocumentCreate,
    DocumentLineIn,
    DocumentLineOut,
    DocumentOut,
    DocumentReceiptOut,
    DocumentSummaryOut,
    DocumentPrepareOut,
    DocumentPreviewOut,
    DocumentPreviewPage,
    DocumentUpdate,
    ExpenseCreate,
    ExpenseOut,
    ExpenseSplitCreate,
    ExpenseUpdate,
    CreditNoteIn,
    InvoiceFromQuote,
    InvoicePaymentReceived,
    NoteImageOut,
    ClientStatementAllocation,
    ClientStatementInvoice,
    ClientStatementOut,
    ClientStatementPayment,
    ClientStatementTotals,
    PartyOut,
    ProjectOut,
    ProjectStatementOut,
    StatementTotals,
    SupplierSpendTotals,
    SupplierStatementOut,
    TravelCreate,
    TravelOut,
    TravelUpdate,
    EntryOut,
)
from app.config import DATA_DIR
from app.services.money import quantize_money, to_decimal

router = APIRouter()

_DOC_STATUSES = {s.value for s in DocumentStatus}
_NOTE_IMAGE_EXT = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
_NOTE_IMAGE_MAX = 6 * 1024 * 1024


def _kind_label(kind: str) -> str:
    if kind == DocumentKind.RFQ.value:
        return "RFQ"
    if kind == DocumentKind.INVOICE.value:
        return "Invoice"
    return "Quote"


def _require_document_feature(db: Session, profile_id: int, kind: str) -> None:
    if kind == DocumentKind.RFQ.value:
        return
    require_feature(db, profile_id, "quotes" if kind == "quote" else "invoices")


def _assert_document_party(
    db: Session, profile_id: int, kind: str, party_id: int | None
) -> PracticeParty | None:
    party = _party(db, profile_id, party_id)
    if kind == DocumentKind.RFQ.value and party is not None and party.kind != PartyKind.SUPPLIER.value:
        raise HTTPException(400, "RFQ vendor must be a supplier from your library")
    return party


def _money(value) -> Decimal:
    return quantize_money(to_decimal(value if value is not None else 0))


def expense_amounts(quantity, unit_amount, amount) -> tuple[Decimal, Decimal, Decimal]:
    """Quantity, price each, and the line total posted to the ledger."""
    qty = quantize_money(to_decimal(quantity if quantity is not None else 1))
    if qty <= 0:
        raise HTTPException(400, "Quantity must be greater than zero")
    if unit_amount is not None:
        each = _money(unit_amount)
        if each < 0:
            raise HTTPException(400, "Amount cannot be negative")
        return qty, each, _money(qty * each)
    if amount is None:
        raise HTTPException(400, "Expense needs an amount")
    total = _money(amount)
    if total < 0:
        raise HTTPException(400, "Amount cannot be negative")
    return qty, _money(total / qty), total


def _quantity_label(quantity, unit_amount) -> str | None:
    qty = quantize_money(to_decimal(quantity or 1))
    if qty == 1:
        return None
    shown = str(int(qty)) if qty == qty.to_integral_value() else f"{qty:.2f}"
    return f"× {shown} @ {_money(unit_amount):.2f} each"


def _clean_notes_json(raw) -> list | None:
    if not raw or not isinstance(raw, list):
        return None
    out: list = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        kind = item.get("type")
        if kind == "text":
            out.append({"type": "text", "body": str(item.get("body") or "")})
        elif kind == "image":
            path = str(item.get("path") or "").replace("\\", "/")
            if not path.startswith("practice_note_images/"):
                continue
            out.append(
                {
                    "type": "image",
                    "path": path,
                    "filename": str(item.get("filename") or Path(path).name),
                }
            )
    return out


def _ledger(db: Session, profile_id: int, ledger_id: int, expect_type: str | None = None) -> PracticeLedger:
    return get_practice_ledger(db, profile_id, ledger_id, expect_type=expect_type)


def _party(db: Session, profile_id: int, party_id: int | None) -> PracticeParty | None:
    if party_id is None:
        return None
    row = (
        db.query(PracticeParty)
        .filter(PracticeParty.id == party_id, PracticeParty.user_profile_id == profile_id)
        .first()
    )
    if not row:
        raise HTTPException(404, "Client or supplier not found")
    return row


def _project(db: Session, profile_id: int, project_id: int | None) -> PracticeProject | None:
    if project_id is None:
        return None
    row = (
        db.query(PracticeProject)
        .filter(PracticeProject.id == project_id, PracticeProject.user_profile_id == profile_id)
        .first()
    )
    if not row:
        raise HTTPException(404, "Project not found")
    return row


def _issuer_card(db: Session, profile: UserProfile) -> AddressCard:
    return resolve_issuer(db, profile)


def _client_card(party: PracticeParty) -> AddressCard:
    return AddressCard(
        name=party.name,
        trading_name=party.trading_name,
        contact_name=party.contact_name,
        email=party.email,
        phone=party.phone,
        address_line1=party.address_line1,
        address_line2=party.address_line2,
        city=party.city,
        postal_code=party.postal_code,
        country=party.country,
        tax_number=party.tax_number,
        vat_number=party.vat_number,
        business_registration_number=getattr(party, "business_registration_number", None),
        notes=getattr(party, "notes", None),
        party_type=getattr(party, "party_type", None) or "individual",
    )


def _bill_to_snapshot(row: PracticeDocument) -> dict | None:
    """Bill To follows the client profile while the document is still linked to one."""
    if row.party:
        return _client_card(row.party).model_dump()
    return row.client_snapshot or None


def _replace_lines(db: Session, document: PracticeDocument, lines: list[DocumentLineIn]) -> Decimal:
    document.lines.clear()
    db.flush()
    total = Decimal("0.00")
    for i, line in enumerate(lines):
        item = (line.item or "").strip()
        desc = (line.description or "").strip()
        if not item and not desc:
            continue
        qty = _money(line.quantity if line.quantity is not None else 1)
        price = _money(0) if document.kind == DocumentKind.RFQ.value else _money(line.unit_price)
        amount = _money(qty * price)
        total += amount
        document.lines.append(
            PracticeDocumentLine(
                item=item,
                description=desc,
                quantity=qty,
                unit_price=price,
                amount=amount,
                sort_order=i,
            )
        )
    return _money(total)


def _stamp_money(row: PracticeDocument, subtotal: Decimal, template, settings) -> None:
    if row.kind == DocumentKind.RFQ.value:
        row.vat_enabled = False
        row.vat_rate = Decimal("0")
        row.subtotal = _money(0)
        row.vat_amount = _money(0)
        row.amount = _money(0)
        row.bank_snapshot = None
        row.disclaimer_snapshot = template.disclaimer
        return
    vat_on, rate = resolve_vat(settings)
    vat = _money(subtotal * rate / Decimal("100")) if vat_on else _money(0)
    row.vat_enabled = vat_on
    row.vat_rate = rate
    row.subtotal = subtotal
    row.vat_amount = vat
    row.amount = _money(subtotal + vat) if vat_on else subtotal
    row.bank_snapshot = bank_dict(template)
    row.disclaimer_snapshot = template.disclaimer


def _document_out(db: Session, row: PracticeDocument) -> DocumentOut:
    party_name = row.party.name if row.party else None
    project_name = row.project.name if row.project else None
    income_name = None
    if row.income_ledger_id:
        led = db.get(PracticeLedger, row.income_ledger_id)
        income_name = led.name if led else None
    source_number = None
    if row.source_quote_id:
        src = db.get(PracticeDocument, row.source_quote_id)
        source_number = src.number if src else None
    profile = db.get(UserProfile, row.user_profile_id)
    issuer = _issuer_card(db, profile) if profile else None
    if issuer is None and row.issuer_snapshot:
        issuer = AddressCard.model_validate(row.issuer_snapshot)
    snap = _bill_to_snapshot(row)
    client = AddressCard.model_validate(snap) if snap else None
    lines = [
        DocumentLineOut(
            id=ln.id,
            item=getattr(ln, "item", "") or "",
            description=ln.description,
            quantity=_money(ln.quantity),
            unit_price=_money(ln.unit_price),
            amount=_money(ln.amount),
            sort_order=ln.sort_order,
        )
        for ln in (row.lines or [])
    ]
    paid, balance = _paid_and_balance(db, row)
    receipts = [
        DocumentReceiptOut(occurred_on=when, amount=amount)
        for when, amount in invoice_receipt_lines(db, row)
    ]
    return DocumentOut(
        id=row.id,
        kind=row.kind,
        number=row.number,
        title=row.title,
        amount=_money(row.amount),
        amount_paid=paid,
        balance=balance,
        receipts=receipts,
        issued_on=row.issued_on,
        due_on=row.due_on,
        party_id=row.party_id,
        party_name=party_name,
        project_id=row.project_id,
        project_name=project_name,
        income_ledger_id=row.income_ledger_id,
        income_ledger_name=income_name,
        source_quote_id=row.source_quote_id,
        source_quote_number=source_number,
        status=row.status,
        credit_reason=(getattr(row, "credit_reason", None) or "").strip() or None,
        notes=row.notes,
        notes_json=getattr(row, "notes_json", None),
        vat_enabled=bool(getattr(row, "vat_enabled", False)),
        vat_rate=_money(getattr(row, "vat_rate", 15) or 15),
        subtotal=_money(getattr(row, "subtotal", row.amount) or 0),
        vat_amount=_money(getattr(row, "vat_amount", 0) or 0),
        issuer=issuer,
        client=client,
        bank=getattr(row, "bank_snapshot", None),
        disclaimer=getattr(row, "disclaimer_snapshot", None),
        has_logo=False,
        lines=lines,
        is_archived=row.is_archived,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def _assert_supplier(db: Session, profile_id: int, supplier_id: int | None) -> PracticeParty | None:
    if supplier_id is None:
        return None
    row = _party(db, profile_id, supplier_id)
    if not row or row.kind != PartyKind.SUPPLIER.value:
        raise HTTPException(400, "Vendor must be a supplier from your library")
    return row


def _expense_out(db: Session, row: PracticeExpense) -> ExpenseOut:
    led = db.get(PracticeLedger, row.ledger_id)
    project = db.get(PracticeProject, row.project_id) if row.project_id else None
    supplier_id = getattr(row, "supplier_id", None)
    supplier = db.get(PracticeParty, supplier_id) if supplier_id else None
    vendor = getattr(row, "vendor_name", None) or (supplier.name if supplier else None)
    staff_id = getattr(row, "staff_id", None)
    staff = db.get(PracticeStaff, staff_id) if staff_id else None
    return ExpenseOut(
        id=row.id,
        project_id=row.project_id,
        project_name=project.name if project else None,
        ledger_id=row.ledger_id,
        ledger_name=led.name if led else None,
        supplier_id=supplier_id,
        supplier_name=supplier.name if supplier else vendor,
        description=row.description,
        vendor_name=vendor,
        amount=_money(row.amount),
        quantity=quantize_money(getattr(row, "quantity", None) or 1),
        unit_amount=_money(getattr(row, "unit_amount", None) if getattr(row, "unit_amount", None) is not None else row.amount),
        incurred_on=row.incurred_on,
        notes=row.notes,
        is_archived=row.is_archived,
        is_refund=bool(getattr(row, "is_refund", False)),
        staff_id=staff_id,
        staff_name=staff.name if staff else None,
        refund_paid=bool(getattr(row, "refund_paid", False)),
        refund_paid_on=getattr(row, "refund_paid_on", None),
        created_at=row.created_at,
    )


def _clean_vendor(value: str | None) -> str | None:
    raw = (value or "").strip()
    return raw or None


def _expense_trail_body(vendor: str | None, notes: str | None, quantity=None, unit_amount=None) -> str | None:
    bits = [
        p
        for p in (
            _quantity_label(quantity, unit_amount) if quantity is not None else None,
            _clean_vendor(vendor),
            (notes or "").strip() or None,
        )
        if p
    ]
    return " · ".join(bits) or None


def _sync_expense_trail(db: Session, profile_id: int, row: PracticeExpense) -> None:
    trail = (
        db.query(PracticeEntry)
        .filter(
            PracticeEntry.user_profile_id == profile_id,
            (PracticeEntry.expense_id == row.id) | (PracticeEntry.paired_expense_id == row.id),
        )
        .first()
    )
    if not trail:
        return
    if trail.paired_expense_id and trail.expense_id:
        company = db.get(PracticeExpense, trail.expense_id)
        staff = db.get(PracticeExpense, trail.paired_expense_id)
        if company and staff:
            trail.amount = _money(company.amount) + _money(staff.amount)
            trail.body = _expense_trail_body(company.vendor_name, company.notes, None, None)
            trail.occurred_on = company.incurred_on
            return
    trail.title = row.description
    trail.body = _expense_trail_body(row.vendor_name, row.notes, row.quantity, row.unit_amount)
    trail.amount = row.amount
    trail.occurred_on = row.incurred_on


def _sync_document_trail(db: Session, profile_id: int, row: PracticeDocument) -> None:
    """Rewrite quote, invoice, and RFQ paper-trail lines from the document.

    Duplicate stores the amount and title once. A later edit has to update those
    lines, or the project file keeps the original invoice.
    """
    label = _kind_label(row.kind)
    amount = None if row.kind == DocumentKind.RFQ.value else row.amount
    entries = (
        db.query(PracticeEntry)
        .filter(
            PracticeEntry.user_profile_id == profile_id,
            PracticeEntry.document_id == row.id,
            PracticeEntry.entry_type.in_(
                [EntryType.QUOTE.value, EntryType.INVOICE.value, EntryType.RFQ.value]
            ),
        )
        .all()
    )
    for entry in entries:
        entry.title = f"{label} {row.number}"
        entry.body = row.title
        entry.amount = amount
        if row.issued_on:
            entry.occurred_on = row.issued_on


def _trail(
    db: Session,
    profile_id: int,
    project_id: int,
    entry_type: str,
    title: str,
    body: str | None = None,
    amount: Decimal | None = None,
    document_id: int | None = None,
    document_ids: list[int] | None = None,
    expense_id: int | None = None,
    paired_expense_id: int | None = None,
    travel_id: int | None = None,
    occurred_on: date | None = None,
) -> None:
    ids = document_ids or ([document_id] if document_id is not None else None)
    first = ids[0] if ids else document_id
    db.add(
        PracticeEntry(
            user_profile_id=profile_id,
            project_id=project_id,
            entry_type=entry_type,
            title=title,
            body=body,
            amount=amount,
            document_id=first,
            document_ids=ids,
            expense_id=expense_id,
            paired_expense_id=paired_expense_id,
            travel_id=travel_id,
            occurred_on=occurred_on or date.today(),
            created_at=datetime.utcnow(),
        )
    )
    project = db.get(PracticeProject, project_id)
    if project:
        project.updated_at = datetime.utcnow()


_PAY_METHOD_LABEL = {
    "eft": "EFT",
    "cash": "Cash",
    "card": "Card",
    "other": "Other",
}


_CREDIT_TOL = Decimal("0.004")


def payment_invoice_ids(row: PracticeEntry) -> list[int]:
    ids: list[int] = []
    extra = getattr(row, "document_ids", None) or []
    if isinstance(extra, str):
        try:
            extra = json.loads(extra)
        except (TypeError, ValueError):
            extra = []
    if isinstance(extra, list):
        for raw in extra:
            try:
                n = int(raw)
            except (TypeError, ValueError):
                continue
            if n not in ids:
                ids.append(n)
    if row.document_id and row.document_id not in ids:
        ids.insert(0, row.document_id)
    return ids


def filter_payment_invoice_ids(
    requested: list[int],
    *,
    on_project: set[int],
    already_linked: set[int],
    claimable: set[int] | None = None,
) -> list[int]:
    """Invoices a receipt on a project file may name.

    A new receipt can name invoices already on this file, and invoices for
    this project's client that are not on any file yet. Editing one can keep
    an invoice that was later delinked, so the receipt stays allocated.
    """
    free = claimable or set()
    chosen: list[int] = []
    for invoice_id in requested:
        if invoice_id in chosen:
            continue
        if invoice_id in on_project or invoice_id in already_linked or invoice_id in free:
            chosen.append(invoice_id)
            continue
        raise HTTPException(404, "Invoice not found on this project file")
    return chosen


def claim_client_invoices(
    db: Session,
    profile_id: int,
    project: PracticeProject,
    invoices: list[PracticeDocument],
) -> None:
    """Put this client's unassigned invoices on the file a receipt just named.

    The receipt is being saved on this project, so the invoice belongs here.
    An invoice already on a file is left where it is.
    """
    if not project.client_id:
        return
    for invoice in invoices:
        if invoice.project_id is not None:
            continue
        if invoice.party_id != project.client_id:
            continue
        if invoice.kind != DocumentKind.INVOICE.value:
            continue
        if invoice.status == DocumentStatus.VOID.value:
            continue
        invoice.project_id = project.id
        invoice.updated_at = datetime.utcnow()
        label = _kind_label(invoice.kind)
        _trail(
            db,
            profile_id,
            project.id,
            invoice.kind,
            f"{label} {invoice.number}",
            invoice.title,
            None if invoice.kind == DocumentKind.RFQ.value else invoice.amount,
            document_id=invoice.id,
            occurred_on=invoice.issued_on,
        )


def _credit_receipt(
    invoice_amounts: dict[int, Decimal],
    credits: dict[int, Decimal],
    raw_amount: Decimal,
    raw_ids: list[int],
) -> list[tuple[int, Decimal]]:
    """Apply one receipt and return each (invoice, amount) it actually credited.

    A receipt linked to one invoice credits its full amount there, even when
    that is only a part payment or an overpayment. A receipt linked to several
    invoices fills each outstanding balance in the order they were ticked
    until the cash is used. That order is the stored document_ids order.
    """
    linked: list[int] = []
    for invoice_id in raw_ids:
        if invoice_id in invoice_amounts and invoice_id not in linked:
            linked.append(invoice_id)
    applied: list[tuple[int, Decimal]] = []
    if not linked:
        return applied
    cash = _money(raw_amount)
    if cash <= 0:
        return applied
    if len(linked) == 1:
        invoice_id = linked[0]
        credits[invoice_id] = _money(credits[invoice_id] + cash)
        applied.append((invoice_id, cash))
        return applied
    for invoice_id in linked:
        if cash <= 0:
            break
        outstanding = _money(invoice_amounts[invoice_id] - credits[invoice_id])
        if outstanding <= 0:
            continue
        take = outstanding if outstanding <= cash else cash
        credits[invoice_id] = _money(credits[invoice_id] + take)
        cash = _money(cash - take)
        applied.append((invoice_id, take))
    return applied


def allocate_invoice_credits(
    invoice_amounts: dict[int, Decimal],
    payments: list[tuple[Decimal, list[int]]],
) -> dict[int, Decimal]:
    """Credit receipts onto invoices in date order."""
    credits = {invoice_id: Decimal("0.00") for invoice_id in invoice_amounts}
    for raw_amount, raw_ids in payments:
        _credit_receipt(invoice_amounts, credits, raw_amount, raw_ids)
    return credits


def receipt_slices_for_invoice(
    invoice_amounts: dict[int, Decimal],
    payments: list[tuple],
    invoice_id: int,
) -> list[tuple]:
    """Each receipt's slice on one invoice, in payment order.

    ``payments`` items are ``(label, amount, invoice_ids)``. The label is
    usually the receipt date and is returned unchanged with the slice.
    """
    if invoice_id not in invoice_amounts:
        return []
    credits = {row_id: Decimal("0.00") for row_id in invoice_amounts}
    lines: list[tuple] = []
    for label, raw_amount, raw_ids in payments:
        for linked_id, take in _credit_receipt(invoice_amounts, credits, raw_amount, raw_ids):
            if linked_id == invoice_id and take > 0:
                lines.append((label, take))
    return lines


def invoice_is_settled(due: Decimal, paid: Decimal) -> bool:
    """Paid in full. A zero receipt does not settle a zero invoice."""
    return _money(paid) > 0 and _money(paid) + _CREDIT_TOL >= _money(due)


def invoice_credit_map(db: Session, profile_id: int, *, refresh: bool = False) -> dict[int, Decimal]:
    key = ("invoice_credits", profile_id)
    if refresh:
        db.info.pop(("invoice_receipts", profile_id), None)
    if not refresh and key in db.info:
        return db.info[key]
    invoices = (
        db.query(PracticeDocument)
        .filter(
            PracticeDocument.user_profile_id == profile_id,
            PracticeDocument.kind == DocumentKind.INVOICE.value,
        )
        .all()
    )
    amounts = {
        row.id: _money(row.amount)
        for row in invoices
        if row.status != DocumentStatus.VOID.value
    }
    payments = (
        db.query(PracticeEntry)
        .filter(
            PracticeEntry.user_profile_id == profile_id,
            PracticeEntry.entry_type == EntryType.PAYMENT.value,
        )
        .order_by(PracticeEntry.occurred_on.asc(), PracticeEntry.id.asc())
        .all()
    )
    credits = allocate_invoice_credits(
        amounts,
        [(_money(pay.amount or 0), payment_invoice_ids(pay)) for pay in payments],
    )
    db.info[key] = credits
    db.info[("invoice_rows", profile_id)] = invoices
    return credits


def invoice_receipt_map(
    db: Session, profile_id: int
) -> dict[int, list[tuple[date | None, Decimal]]]:
    """Each invoice's allocated slices, oldest first. Cached for this request."""
    key = ("invoice_receipts", profile_id)
    cached = db.info.get(key)
    if cached is not None:
        return cached
    invoices = (
        db.query(PracticeDocument)
        .filter(
            PracticeDocument.user_profile_id == profile_id,
            PracticeDocument.kind == DocumentKind.INVOICE.value,
        )
        .all()
    )
    amounts = {
        inv.id: _money(inv.amount)
        for inv in invoices
        if inv.status != DocumentStatus.VOID.value and inv.id is not None
    }
    lines: dict[int, list[tuple[date | None, Decimal]]] = {invoice_id: [] for invoice_id in amounts}
    if not amounts:
        db.info[key] = lines
        return lines
    payments = (
        db.query(PracticeEntry)
        .filter(
            PracticeEntry.user_profile_id == profile_id,
            PracticeEntry.entry_type == EntryType.PAYMENT.value,
        )
        .order_by(PracticeEntry.occurred_on.asc(), PracticeEntry.id.asc())
        .all()
    )
    credits = {invoice_id: Decimal("0.00") for invoice_id in amounts}
    for pay in payments:
        when = pay.occurred_on
        if when is None and pay.created_at is not None:
            when = pay.created_at.date()
        for linked_id, take in _credit_receipt(
            amounts, credits, _money(pay.amount or 0), payment_invoice_ids(pay)
        ):
            if take > 0 and linked_id in lines:
                lines[linked_id].append((when, take))
    db.info[key] = lines
    return lines


def invoice_receipt_lines(db: Session, row: PracticeDocument) -> list[tuple[date | None, Decimal]]:
    """Allocated receipts on this invoice, oldest first. Each amount is this invoice's slice."""
    if row.kind != DocumentKind.INVOICE.value or row.status == DocumentStatus.VOID.value or not row.id:
        return []
    return list(invoice_receipt_map(db, row.user_profile_id).get(row.id, []))


def _paid_and_balance(db: Session, row: PracticeDocument) -> tuple[Decimal, Decimal]:
    due = _money(row.amount)
    if row.status == DocumentStatus.VOID.value:
        return Decimal("0.00"), Decimal("0.00")
    if row.kind != DocumentKind.INVOICE.value:
        return Decimal("0.00"), due
    paid = _money(invoice_credit_map(db, row.user_profile_id).get(row.id, 0))
    # A Paid invoice with no linked receipt was closed on purpose. Keep it closed.
    if row.status == DocumentStatus.PAID.value and paid <= 0:
        return due, Decimal("0.00")
    balance = due - paid
    if balance < 0:
        balance = Decimal("0.00")
    return paid, _money(balance)


def apply_invoice_settlement(
    db: Session,
    profile_id: int,
    touched_ids: list[int] | None = None,
) -> bool:
    """Mark Paid only when linked receipts cover the invoice.

    A passive refresh (opening the invoice list) reopens a part-paid invoice.
    It leaves a Paid invoice with no linked receipt alone. touched_ids are
    invoices whose payment link just changed, so removing the last receipt
    opens them again.
    """
    credits = invoice_credit_map(db, profile_id, refresh=True)
    touched = {invoice_id for invoice_id in (touched_ids or []) if invoice_id is not None}
    changed = False
    for row in db.info.get(("invoice_rows", profile_id), []):
        if row.status == DocumentStatus.VOID.value:
            continue
        due = _money(row.amount)
        paid = _money(credits.get(row.id, 0))
        settled = invoice_is_settled(due, paid)
        if settled:
            if row.status != DocumentStatus.PAID.value:
                row.status = DocumentStatus.PAID.value
                row.updated_at = datetime.utcnow()
                changed = True
            continue
        if row.status != DocumentStatus.PAID.value:
            continue
        if paid > 0 or row.id in touched:
            row.status = DocumentStatus.DRAFT.value
            row.updated_at = datetime.utcnow()
            changed = True
    return changed


def refresh_invoice_settlement(db: Session, profile_id: int) -> bool:
    """Correct stored Paid flags while a page is being read. Caller commits."""
    changed = apply_invoice_settlement(db, profile_id)
    if changed:
        db.commit()
    return changed


def sync_invoice_payment_status(db: Session, profile_id: int, invoice_id: int | None) -> None:
    if invoice_id is None:
        return
    apply_invoice_settlement(db, profile_id, [invoice_id])


def sync_payment_invoices(db: Session, profile_id: int, invoice_ids: list[int | None]) -> None:
    apply_invoice_settlement(db, profile_id, [invoice_id for invoice_id in invoice_ids if invoice_id is not None])


def record_invoice_payment(
    db: Session,
    profile_id: int,
    invoice: PracticeDocument,
    *,
    amount: Decimal,
    occurred_on: date | None,
    method: str | None,
    note: str | None,
) -> None:
    if invoice.kind != DocumentKind.INVOICE.value:
        raise HTTPException(400, "Only invoices can be marked paid")
    if invoice.status == DocumentStatus.VOID.value:
        raise HTTPException(400, "A cancelled invoice cannot be marked paid")
    if amount is None or amount <= 0:
        raise HTTPException(400, "A received payment needs an amount")
    method_key = (method or "eft").strip().lower()
    method_label = _PAY_METHOD_LABEL.get(method_key, "Other")
    day = occurred_on or date.today()
    bits = [
        f"Received {day.isoformat()}",
        method_label,
        f"against {invoice.number}",
        (note or "").strip() or None,
    ]
    if invoice.project_id:
        _trail(
            db,
            profile_id,
            invoice.project_id,
            EntryType.PAYMENT.value,
            f"Payment · {invoice.number}",
            " · ".join(x for x in bits if x) or None,
            amount=_money(amount),
            document_id=invoice.id,
            document_ids=[invoice.id],
            occurred_on=day,
        )
        db.flush()
        apply_invoice_settlement(db, profile_id, [invoice.id])
        return
    if invoice_is_settled(_money(invoice.amount), _money(amount)):
        invoice.status = DocumentStatus.PAID.value
        invoice.updated_at = datetime.utcnow()
        return
    raise HTTPException(
        400,
        "A part payment has to be recorded on the project file so the balance stays open.",
    )


@router.get("/documents", response_model=list[DocumentOut])
def list_documents(
    kind: str | None = Query(default=None, pattern="^(quote|invoice|rfq)$"),
    project_id: int | None = None,
    party_id: int | None = None,
    include_archived: bool = False,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    q = db.query(PracticeDocument).filter(PracticeDocument.user_profile_id == profile_id)
    if kind:
        q = q.filter(PracticeDocument.kind == kind)
    if project_id is not None:
        q = q.filter(PracticeDocument.project_id == project_id)
    if party_id is not None:
        q = q.filter(PracticeDocument.party_id == party_id)
    if not include_archived:
        q = q.filter(PracticeDocument.is_archived.is_(False))
    rows = q.order_by(PracticeDocument.issued_on.desc(), PracticeDocument.id.desc()).all()
    if kind in (None, DocumentKind.INVOICE.value):
        refresh_invoice_settlement(db, profile_id)
    return [_document_out(db, r) for r in rows]


def document_summaries(db: Session, profile_id: int, kind: str | None) -> list[DocumentSummaryOut]:
    """Current list rows only. Lines, issuer, and receipts stay on the open document."""
    q = (
        db.query(PracticeDocument)
        .options(joinedload(PracticeDocument.party))
        .filter(PracticeDocument.user_profile_id == profile_id)
    )
    if kind:
        q = q.filter(PracticeDocument.kind == kind)
    q = q.filter(PracticeDocument.is_archived.is_(False))
    rows = q.order_by(PracticeDocument.issued_on.desc(), PracticeDocument.id.desc()).all()
    if kind in (None, DocumentKind.INVOICE.value):
        refresh_invoice_settlement(db, profile_id)
    out: list[DocumentSummaryOut] = []
    for row in rows:
        paid, balance = _paid_and_balance(db, row)
        out.append(
            DocumentSummaryOut(
                id=row.id,
                kind=row.kind,
                number=row.number,
                title=row.title,
                amount=_money(row.amount),
                amount_paid=paid,
                balance=balance,
                status=row.status,
                party_name=row.party.name if row.party else None,
                issued_on=row.issued_on,
                is_archived=row.is_archived,
                updated_at=row.updated_at,
            )
        )
    return out


@router.get("/documents/summary", response_model=list[DocumentSummaryOut])
def list_document_summaries(
    kind: str | None = Query(default=None, pattern="^(quote|invoice|rfq)$"),
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    return document_summaries(db, profile_id, kind)


@router.get("/documents/prepare", response_model=DocumentPrepareOut)
def prepare_document(
    kind: str = Query(pattern="^(quote|invoice|rfq)$"),
    party_id: int | None = None,
    project_id: int | None = None,
    db: Session = Depends(get_db),
    profile: UserProfile = Depends(get_active_profile),
):
    _require_document_feature(db, profile.id, kind)
    party = _assert_document_party(db, profile.id, kind, party_id)
    project = _project(db, profile.id, project_id)
    if kind != DocumentKind.RFQ.value and project and party is None and project.client:
        party = project.client
    sales = (
        db.query(PracticeLedger)
        .filter(
            PracticeLedger.user_profile_id == profile.id,
            PracticeLedger.type == "income",
            PracticeLedger.is_archived.is_(False),
        )
        .order_by(PracticeLedger.sort_order.asc(), PracticeLedger.name.asc())
        .all()
    )
    default_led = next((l for l in sales if "sales" in l.name.lower()), sales[0] if sales else None)
    title = project.name if project else (party.name if party else _kind_label(kind))
    issued = date.today()
    tmpl = get_or_create_template(db, profile.id, kind)
    settings = get_or_create_settings(db, profile.id)
    vat_on, vat_rate = resolve_vat(settings)
    if kind == DocumentKind.RFQ.value:
        vat_on, vat_rate = False, Decimal("0")
    logo_path, _src = resolve_logo_path(db, profile)
    return DocumentPrepareOut(
        kind=kind,
        number=peek_document_number(db, profile.id, kind, party),
        currency=profile.currency or "ZAR",
        suggested_title=title,
        issued_on=issued,
        issuer=_issuer_card(db, profile),
        client=_client_card(party) if party else None,
        party_id=party.id if party else None,
        project_id=project.id if project else None,
        project_name=project.name if project else None,
        default_income_ledger_id=default_led.id if default_led else None,
        default_income_ledger_name=default_led.name if default_led else None,
        vat_enabled=vat_on,
        vat_rate=vat_rate,
        has_logo=logo_path is not None,
        bank=None if kind == DocumentKind.RFQ.value else bank_dict(tmpl),
        disclaimer=tmpl.disclaimer,
    )


@router.post("/documents", response_model=DocumentOut, status_code=201)
def create_document(
    body: DocumentCreate,
    db: Session = Depends(get_db),
    profile: UserProfile = Depends(get_active_profile),
):
    _require_document_feature(db, profile.id, body.kind)
    if body.status not in _DOC_STATUSES:
        raise HTTPException(400, "Invalid document status")
    if body.status == DocumentStatus.VOID.value:
        raise HTTPException(400, "Credit this invoice and give a reason")
    party = _assert_document_party(db, profile.id, body.kind, body.party_id)
    project = _project(db, profile.id, body.project_id)
    income_id = body.income_ledger_id
    if body.kind == DocumentKind.INVOICE.value:
        if not income_id:
            raise HTTPException(400, "Pick a sales / income ledger for this invoice")
        _ledger(db, profile.id, income_id, expect_type="income")
    else:
        income_id = None

    source_id = body.source_quote_id
    if source_id:
        src = (
            db.query(PracticeDocument)
            .filter(
                PracticeDocument.id == source_id,
                PracticeDocument.user_profile_id == profile.id,
                PracticeDocument.kind == DocumentKind.QUOTE.value,
            )
            .first()
        )
        if not src:
            raise HTTPException(404, "Source quote not found")

    row = PracticeDocument(
        user_profile_id=profile.id,
        kind=body.kind,
        number=take_document_number(db, profile.id, body.kind, party),
        title=body.title.strip(),
        amount=_money(0),
        issued_on=body.issued_on or date.today(),
        due_on=None,
        party_id=body.party_id,
        project_id=body.project_id,
        income_ledger_id=income_id,
        source_quote_id=source_id,
        status=body.status,
        notes=body.notes,
        notes_json=_clean_notes_json(body.notes_json),
        issuer_snapshot=_issuer_card(db, profile).model_dump(),
        client_snapshot=_client_card(party).model_dump() if party else None,
    )
    db.add(row)
    db.flush()
    tmpl = get_or_create_template(db, profile.id, body.kind)
    settings = get_or_create_settings(db, profile.id)
    if body.lines:
        subtotal = _replace_lines(db, row, body.lines)
    else:
        subtotal = _money(body.amount)
    _stamp_money(row, subtotal, tmpl, settings)
    if project:
        label = _kind_label(body.kind)
        _trail(
            db,
            profile.id,
            project.id,
            body.kind,
            f"{label} {row.number}",
            body.title.strip(),
            None if body.kind == DocumentKind.RFQ.value else row.amount,
            document_id=row.id,
            occurred_on=row.issued_on,
        )
    db.commit()
    db.refresh(row)
    return _document_out(db, row)


@router.post("/note-images", response_model=NoteImageOut)
async def upload_note_image(
    file: UploadFile = File(...),
    profile: UserProfile = Depends(get_active_profile),
):
    filename = file.filename or "image.png"
    ext = Path(filename).suffix.lower()
    if ext not in _NOTE_IMAGE_EXT:
        raise HTTPException(400, "Image must be PNG, JPG, WEBP, or GIF")
    raw = await file.read()
    if not raw:
        raise HTTPException(400, "Empty file")
    if len(raw) > _NOTE_IMAGE_MAX:
        raise HTTPException(400, "Image must be 6 MB or smaller")
    rel = f"practice_note_images/p{profile.id}_{uuid4().hex[:12]}{ext}"
    dest = DATA_DIR / rel
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(raw)
    return NoteImageOut(path=rel, filename=filename)


@router.get("/note-images")
def get_note_image(
    path: str,
    profile: UserProfile = Depends(get_active_profile),
):
    rel = (path or "").replace("\\", "/").lstrip("/")
    prefix = f"practice_note_images/p{profile.id}_"
    if not rel.startswith(prefix):
        raise HTTPException(404, "Image not found")
    full = DATA_DIR / rel
    if not full.is_file():
        raise HTTPException(404, "Image not found")
    media = "image/png"
    suf = full.suffix.lower()
    if suf in (".jpg", ".jpeg"):
        media = "image/jpeg"
    elif suf == ".webp":
        media = "image/webp"
    elif suf == ".gif":
        media = "image/gif"
    return FileResponse(full, media_type=media, filename=full.name)


def _document_pdf_bytes(db: Session, profile: UserProfile, row: PracticeDocument) -> bytes:
    from app.modules.practice.document_pdf import generate_document_pdf

    logo, _src = resolve_logo_path(db, profile)
    payments = None
    balance_due = None
    if row.kind == DocumentKind.INVOICE.value:
        payments = invoice_receipt_lines(db, row)
        _, balance_due = _paid_and_balance(db, row)
    return generate_document_pdf(
        row,
        currency=profile.currency or "ZAR",
        logo_path=str(logo) if logo else None,
        issuer=_issuer_card(db, profile).model_dump(),
        client=_bill_to_snapshot(row),
        payments=payments,
        balance_due=balance_due,
    )


def _documents_for_batch(
    db: Session, profile_id: int, ids: list[int]
) -> list[PracticeDocument]:
    if not ids:
        raise HTTPException(400, "Pick at least one invoice")
    if len(ids) > 50:
        raise HTTPException(400, "Print up to 50 invoices at a time")
    seen: set[int] = set()
    ordered_ids: list[int] = []
    for doc_id in ids:
        if doc_id in seen:
            continue
        seen.add(doc_id)
        ordered_ids.append(doc_id)
    rows = (
        db.query(PracticeDocument)
        .options(joinedload(PracticeDocument.lines), joinedload(PracticeDocument.party))
        .filter(
            PracticeDocument.id.in_(ordered_ids),
            PracticeDocument.user_profile_id == profile_id,
            PracticeDocument.is_archived.is_(False),
        )
        .all()
    )
    by_id = {row.id: row for row in rows}
    missing = [doc_id for doc_id in ordered_ids if doc_id not in by_id]
    if missing:
        raise HTTPException(404, "One of the invoices was not found")
    out = [by_id[doc_id] for doc_id in ordered_ids]
    for row in out:
        if row.kind != DocumentKind.INVOICE.value:
            raise HTTPException(400, "Batch print is for invoices only")
        _require_document_feature(db, profile_id, row.kind)
    if refresh_invoice_settlement(db, profile_id):
        for row in out:
            db.refresh(row)
    return out


def _batch_pdf_bytes(db: Session, profile: UserProfile, rows: list[PracticeDocument]) -> bytes:
    from app.modules.practice.document_pdf import merge_pdfs

    blobs = [_document_pdf_bytes(db, profile, row) for row in rows]
    return merge_pdfs(blobs)


@router.post("/documents/batch-preview", response_model=DocumentPreviewOut)
def documents_batch_preview(
    body: DocumentBatchIn,
    db: Session = Depends(get_db),
    profile: UserProfile = Depends(get_active_profile),
):
    """PNG pages of several invoices in one preview — one print dialog."""
    import base64

    rows = _documents_for_batch(db, profile.id, body.ids)
    from app.modules.practice.document_pdf import rasterize_pdf_pages

    pdf_bytes = _batch_pdf_bytes(db, profile, rows)
    pngs = rasterize_pdf_pages(pdf_bytes)
    if not pngs:
        raise HTTPException(500, "Could not render document preview")
    pages = [
        DocumentPreviewPage(
            index=i,
            data_url="data:image/png;base64," + base64.b64encode(png).decode("ascii"),
        )
        for i, png in enumerate(pngs)
    ]
    numbers = ", ".join(row.number for row in rows[:4])
    if len(rows) > 4:
        numbers += f" +{len(rows) - 4} more"
    title = f"{len(rows)} invoices · {numbers}" if len(rows) > 1 else f"Invoice {rows[0].number}"
    return DocumentPreviewOut(
        kind=DocumentKind.INVOICE.value,
        number=rows[0].number if len(rows) == 1 else "BATCH",
        title=title,
        page_count=len(pages),
        pages=pages,
    )


@router.post("/documents/batch-pdf")
def documents_batch_pdf(
    body: DocumentBatchIn,
    db: Session = Depends(get_db),
    profile: UserProfile = Depends(get_active_profile),
):
    rows = _documents_for_batch(db, profile.id, body.ids)
    pdf_bytes = _batch_pdf_bytes(db, profile, rows)
    if len(rows) == 1:
        safe = (rows[0].number or "invoice").replace(" ", "_")
        filename = f"invoice_{safe}.pdf"
    else:
        filename = f"invoices_{len(rows)}.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="{filename}"'},
    )


@router.get("/documents/{document_id}", response_model=DocumentOut)
def get_document(
    document_id: int,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    row = (
        db.query(PracticeDocument)
        .filter(PracticeDocument.id == document_id, PracticeDocument.user_profile_id == profile_id)
        .first()
    )
    if not row:
        raise HTTPException(404, "Document not found")
    if row.kind == DocumentKind.INVOICE.value:
        refresh_invoice_settlement(db, profile_id)
    return _document_out(db, row)


@router.get("/documents/{document_id}/pdf")
def document_pdf(
    document_id: int,
    db: Session = Depends(get_db),
    profile: UserProfile = Depends(get_active_profile),
):
    row = (
        db.query(PracticeDocument)
        .options(joinedload(PracticeDocument.lines), joinedload(PracticeDocument.party))
        .filter(PracticeDocument.id == document_id, PracticeDocument.user_profile_id == profile.id)
        .first()
    )
    if not row:
        raise HTTPException(404, "Document not found")
    _require_document_feature(db, profile.id, row.kind)
    if row.kind == DocumentKind.INVOICE.value and refresh_invoice_settlement(db, profile.id):
        db.refresh(row)
    pdf_bytes = _document_pdf_bytes(db, profile, row)
    safe = (row.number or row.kind).replace(" ", "_")
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="{row.kind}_{safe}.pdf"'},
    )


@router.get("/documents/{document_id}/preview", response_model=DocumentPreviewOut)
def document_preview(
    document_id: int,
    db: Session = Depends(get_db),
    profile: UserProfile = Depends(get_active_profile),
):
    """PNG pages of the quote/invoice/RFQ template — shown in-app, no browser PDF plugin."""
    import base64

    row = (
        db.query(PracticeDocument)
        .options(joinedload(PracticeDocument.lines), joinedload(PracticeDocument.party))
        .filter(PracticeDocument.id == document_id, PracticeDocument.user_profile_id == profile.id)
        .first()
    )
    if not row:
        raise HTTPException(404, "Document not found")
    _require_document_feature(db, profile.id, row.kind)
    if row.kind == DocumentKind.INVOICE.value and refresh_invoice_settlement(db, profile.id):
        db.refresh(row)
    from app.modules.practice.document_pdf import rasterize_pdf_pages

    pdf_bytes = _document_pdf_bytes(db, profile, row)
    pngs = rasterize_pdf_pages(pdf_bytes)
    if not pngs:
        raise HTTPException(500, "Could not render document preview")
    pages = [
        DocumentPreviewPage(
            index=i,
            data_url="data:image/png;base64," + base64.b64encode(png).decode("ascii"),
        )
        for i, png in enumerate(pngs)
    ]
    return DocumentPreviewOut(
        kind=row.kind,
        number=row.number,
        title=row.title,
        page_count=len(pages),
        pages=pages,
    )


@router.patch("/documents/{document_id}", response_model=DocumentOut)
def update_document(
    document_id: int,
    body: DocumentUpdate,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    row = (
        db.query(PracticeDocument)
        .filter(PracticeDocument.id == document_id, PracticeDocument.user_profile_id == profile_id)
        .first()
    )
    if not row:
        raise HTTPException(404, "Document not found")
    if row.status == DocumentStatus.VOID.value:
        raise HTTPException(400, "This invoice is cancelled")
    _require_document_feature(db, profile_id, row.kind)
    data = body.model_dump(exclude_unset=True)
    if "status" in data and data["status"] is not None and data["status"] not in _DOC_STATUSES:
        raise HTTPException(400, "Invalid document status")
    if data.get("status") == DocumentStatus.VOID.value:
        raise HTTPException(400, "Credit this invoice and give a reason")
    if "party_id" in data:
        _assert_document_party(db, profile_id, row.kind, data["party_id"])
    if "project_id" in data:
        _project(db, profile_id, data["project_id"])
    if "income_ledger_id" in data and data["income_ledger_id"] is not None:
        _ledger(db, profile_id, data["income_ledger_id"], expect_type="income")
    if "amount" in data and data["amount"] is not None:
        data["amount"] = _money(data["amount"])
    if "title" in data and data["title"] is not None:
        data["title"] = data["title"].strip()
    if "notes_json" in data:
        data["notes_json"] = _clean_notes_json(data["notes_json"])
    if "due_on" in data:
        data["due_on"] = None
    old_project_id = row.project_id
    lines = data.pop("lines", None)
    for key, value in data.items():
        setattr(row, key, value)
    if lines is not None:
        parsed = [
            DocumentLineIn.model_validate(x) if not isinstance(x, DocumentLineIn) else x for x in lines
        ]
        subtotal = _replace_lines(db, row, parsed)
        tmpl = get_or_create_template(db, profile_id, row.kind)
        settings = get_or_create_settings(db, profile_id)
        _stamp_money(row, subtotal, tmpl, settings)
    profile = db.get(UserProfile, profile_id)
    if profile:
        row.issuer_snapshot = _issuer_card(db, profile).model_dump()
    if row.party:
        row.client_snapshot = _client_card(row.party).model_dump()
    if row.project_id and row.project_id != old_project_id:
        label = _kind_label(row.kind)
        _trail(
            db,
            profile_id,
            row.project_id,
            row.kind,
            f"{label} {row.number}",
            row.title,
            None if row.kind == DocumentKind.RFQ.value else row.amount,
            document_id=row.id,
            occurred_on=row.issued_on,
        )
    _sync_document_trail(db, profile_id, row)
    row.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(row)
    return _document_out(db, row)


@router.post("/documents/{document_id}/payment-received", response_model=DocumentOut)
def document_payment_received(
    document_id: int,
    body: InvoicePaymentReceived,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    """Mark an invoice Paid. If it sits on a project file, also write a paper-trail payment."""
    row = (
        db.query(PracticeDocument)
        .filter(PracticeDocument.id == document_id, PracticeDocument.user_profile_id == profile_id)
        .first()
    )
    if not row:
        raise HTTPException(404, "Document not found")
    _require_document_feature(db, profile_id, row.kind)
    amount = _money(body.amount if body.amount is not None else row.amount)
    record_invoice_payment(
        db,
        profile_id,
        row,
        amount=amount,
        occurred_on=body.occurred_on,
        method=body.method,
        note=body.note,
    )
    db.commit()
    db.refresh(row)
    return _document_out(db, row)


def credit_invoice(db: Session, profile_id: int, document_id: int, reason: str) -> PracticeDocument:
    """Cancel an invoice. The row stays, with a reason, and drops out of totals."""
    text = " ".join((reason or "").split())
    if not text:
        raise HTTPException(400, "Give a reason for this credit note")
    if len(text) > 500:
        raise HTTPException(400, "Keep the reason to 500 characters")
    row = (
        db.query(PracticeDocument)
        .filter(PracticeDocument.id == document_id, PracticeDocument.user_profile_id == profile_id)
        .first()
    )
    if not row or row.kind != DocumentKind.INVOICE.value:
        raise HTTPException(404, "Invoice not found")
    if row.status == DocumentStatus.VOID.value:
        raise HTTPException(400, "This invoice is already cancelled")
    row.status = DocumentStatus.VOID.value
    row.credit_reason = text
    row.updated_at = datetime.utcnow()
    _sync_document_trail(db, profile_id, row)
    return row


@router.post("/documents/{document_id}/credit-note", response_model=DocumentOut)
def credit_note_document(
    document_id: int,
    body: CreditNoteIn,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    require_feature(db, profile_id, "invoices")
    row = credit_invoice(db, profile_id, document_id, body.reason)
    db.commit()
    db.refresh(row)
    return _document_out(db, row)


@router.post("/quotes/{quote_id}/invoice", response_model=DocumentOut, status_code=201)
def invoice_from_quote(
    quote_id: int,
    body: InvoiceFromQuote,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    require_feature(db, profile_id, "quotes")
    require_feature(db, profile_id, "invoices")
    quote = (
        db.query(PracticeDocument)
        .filter(
            PracticeDocument.id == quote_id,
            PracticeDocument.user_profile_id == profile_id,
            PracticeDocument.kind == DocumentKind.QUOTE.value,
        )
        .first()
    )
    if not quote:
        raise HTTPException(404, "Quote not found")
    _ledger(db, profile_id, body.income_ledger_id, expect_type="income")
    profile = db.get(UserProfile, profile_id)
    invoice = PracticeDocument(
        user_profile_id=profile_id,
        kind=DocumentKind.INVOICE.value,
        number=take_document_number(db, profile_id, DocumentKind.INVOICE.value, quote.party),
        title=quote.title,
        amount=_money(quote.amount),
        issued_on=body.issued_on or date.today(),
        due_on=None,
        party_id=quote.party_id,
        project_id=quote.project_id,
        income_ledger_id=body.income_ledger_id,
        source_quote_id=quote.id,
        status=DocumentStatus.DRAFT.value,
        notes=body.notes or quote.notes,
        notes_json=getattr(quote, "notes_json", None),
        issuer_snapshot=_issuer_card(db, profile).model_dump() if profile else quote.issuer_snapshot,
        client_snapshot=_bill_to_snapshot(quote),
    )
    db.add(invoice)
    db.flush()
    tmpl = get_or_create_template(db, profile_id, "invoice")
    settings = get_or_create_settings(db, profile_id)
    if quote.lines:
        subtotal = _replace_lines(
            db,
            invoice,
            [
                DocumentLineIn(
                    item=getattr(ln, "item", "") or "",
                    description=ln.description,
                    quantity=ln.quantity,
                    unit_price=ln.unit_price,
                )
                for ln in quote.lines
            ],
        )
    else:
        subtotal = _money(quote.subtotal or quote.amount)
    _stamp_money(invoice, subtotal, tmpl, settings)
    quote.status = DocumentStatus.INVOICED.value
    quote.updated_at = datetime.utcnow()
    if quote.project_id:
        _trail(
            db,
            profile_id,
            quote.project_id,
            EntryType.INVOICE.value,
            f"Invoice {invoice.number} from {quote.number}",
            quote.title,
            _money(invoice.amount),
            document_id=invoice.id,
            occurred_on=invoice.issued_on,
        )
    db.commit()
    db.refresh(invoice)
    return _document_out(db, invoice)


@router.post("/quotes/{quote_id}/duplicate", response_model=DocumentOut, status_code=201)
def duplicate_quote(
    quote_id: int,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    require_feature(db, profile_id, "quotes")
    quote = (
        db.query(PracticeDocument)
        .filter(
            PracticeDocument.id == quote_id,
            PracticeDocument.user_profile_id == profile_id,
            PracticeDocument.kind == DocumentKind.QUOTE.value,
        )
        .first()
    )
    if not quote:
        raise HTTPException(404, "Quote not found")
    profile = db.get(UserProfile, profile_id)
    copy = PracticeDocument(
        user_profile_id=profile_id,
        kind=DocumentKind.QUOTE.value,
        number=take_document_number(db, profile_id, DocumentKind.QUOTE.value, quote.party),
        title=quote.title,
        amount=_money(quote.amount),
        issued_on=date.today(),
        due_on=None,
        party_id=quote.party_id,
        project_id=quote.project_id,
        income_ledger_id=None,
        source_quote_id=None,
        status=DocumentStatus.DRAFT.value,
        notes=quote.notes,
        notes_json=getattr(quote, "notes_json", None),
        issuer_snapshot=_issuer_card(db, profile).model_dump() if profile else quote.issuer_snapshot,
        client_snapshot=_bill_to_snapshot(quote),
    )
    db.add(copy)
    db.flush()
    tmpl = get_or_create_template(db, profile_id, "quote")
    settings = get_or_create_settings(db, profile_id)
    if quote.lines:
        subtotal = _replace_lines(
            db,
            copy,
            [
                DocumentLineIn(
                    item=getattr(ln, "item", "") or "",
                    description=ln.description,
                    quantity=ln.quantity,
                    unit_price=ln.unit_price,
                )
                for ln in quote.lines
            ],
        )
    else:
        subtotal = _money(quote.subtotal or quote.amount)
    _stamp_money(copy, subtotal, tmpl, settings)
    if copy.project_id:
        _trail(
            db,
            profile_id,
            copy.project_id,
            EntryType.QUOTE.value,
            f"Quote {copy.number}",
            copy.title,
            copy.amount,
            document_id=copy.id,
            occurred_on=copy.issued_on,
        )
    db.commit()
    db.refresh(copy)
    return _document_out(db, copy)


@router.post("/invoices/{invoice_id}/duplicate", response_model=DocumentOut, status_code=201)
def duplicate_invoice(
    invoice_id: int,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    """Copy an invoice into a new draft. Payments and the paid stamp stay on the original."""
    require_feature(db, profile_id, "invoices")
    invoice = (
        db.query(PracticeDocument)
        .filter(
            PracticeDocument.id == invoice_id,
            PracticeDocument.user_profile_id == profile_id,
            PracticeDocument.kind == DocumentKind.INVOICE.value,
        )
        .first()
    )
    if not invoice:
        raise HTTPException(404, "Invoice not found")
    if not invoice.income_ledger_id:
        raise HTTPException(400, "This invoice has no sales ledger to copy")
    _ledger(db, profile_id, invoice.income_ledger_id, expect_type="income")
    profile = db.get(UserProfile, profile_id)
    copy = PracticeDocument(
        user_profile_id=profile_id,
        kind=DocumentKind.INVOICE.value,
        number=take_document_number(db, profile_id, DocumentKind.INVOICE.value, invoice.party),
        title=invoice.title,
        amount=_money(invoice.amount),
        issued_on=date.today(),
        due_on=None,
        party_id=invoice.party_id,
        project_id=invoice.project_id,
        income_ledger_id=invoice.income_ledger_id,
        source_quote_id=None,
        status=DocumentStatus.DRAFT.value,
        notes=invoice.notes,
        notes_json=getattr(invoice, "notes_json", None),
        issuer_snapshot=_issuer_card(db, profile).model_dump() if profile else invoice.issuer_snapshot,
        client_snapshot=_bill_to_snapshot(invoice),
    )
    db.add(copy)
    db.flush()
    tmpl = get_or_create_template(db, profile_id, "invoice")
    settings = get_or_create_settings(db, profile_id)
    if invoice.lines:
        subtotal = _replace_lines(
            db,
            copy,
            [
                DocumentLineIn(
                    item=getattr(ln, "item", "") or "",
                    description=ln.description,
                    quantity=ln.quantity,
                    unit_price=ln.unit_price,
                )
                for ln in invoice.lines
            ],
        )
    else:
        subtotal = _money(invoice.subtotal or invoice.amount)
    _stamp_money(copy, subtotal, tmpl, settings)
    if copy.project_id:
        _trail(
            db,
            profile_id,
            copy.project_id,
            EntryType.INVOICE.value,
            f"Invoice {copy.number}",
            copy.title,
            copy.amount,
            document_id=copy.id,
            occurred_on=copy.issued_on,
        )
    db.commit()
    db.refresh(copy)
    return _document_out(db, copy)


@router.get("/expenses", response_model=list[ExpenseOut])
def list_expenses(
    project_id: int | None = None,
    supplier_id: int | None = None,
    include_archived: bool = False,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    q = db.query(PracticeExpense).filter(PracticeExpense.user_profile_id == profile_id)
    if project_id is not None:
        q = q.filter(PracticeExpense.project_id == project_id)
    if supplier_id is not None:
        q = q.filter(PracticeExpense.supplier_id == supplier_id)
    if not include_archived:
        q = q.filter(PracticeExpense.is_archived.is_(False))
    return [_expense_out(db, r) for r in q.order_by(PracticeExpense.incurred_on.desc(), PracticeExpense.id.desc()).all()]


@router.post("/expenses", response_model=ExpenseOut, status_code=201)
def create_expense(
    body: ExpenseCreate,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    require_feature(db, profile_id, "projects")
    project = _project(db, profile_id, body.project_id)
    if not project:
        raise HTTPException(400, "Expense must sit on a project file")
    _ledger(db, profile_id, body.ledger_id, expect_type="expense")
    quantity, unit_amount, amount = expense_amounts(body.quantity, body.unit_amount, body.amount)
    supplier = _assert_supplier(db, profile_id, body.supplier_id)
    vendor = (supplier.name if supplier else None) or _clean_vendor(body.vendor_name)
    notes = (body.notes or "").strip() or None
    flags = resolve_refund(
        is_refund=bool(body.is_refund),
        staff_id=body.staff_id,
        refund_paid=False,
        refund_paid_on=None,
        clear_staff=True,
    )
    if flags["is_refund"]:
        flags["staff_id"] = assert_refund_staff(db, profile_id, flags["staff_id"])
    row = PracticeExpense(
        user_profile_id=profile_id,
        project_id=body.project_id,
        ledger_id=body.ledger_id,
        supplier_id=supplier.id if supplier else None,
        description=body.description.strip(),
        vendor_name=vendor,
        amount=amount,
        quantity=quantity,
        unit_amount=unit_amount,
        incurred_on=body.incurred_on or date.today(),
        notes=notes,
        is_refund=flags["is_refund"],
        staff_id=flags["staff_id"],
        refund_paid=flags["refund_paid"],
        refund_paid_on=flags["refund_paid_on"],
    )
    db.add(row)
    db.flush()
    _trail(
        db,
        profile_id,
        project.id,
        EntryType.EXPENSE.value,
        body.description.strip(),
        _expense_trail_body(vendor, notes, quantity, unit_amount),
        amount,
        expense_id=row.id,
        occurred_on=row.incurred_on,
    )
    db.commit()
    db.refresh(row)
    return _expense_out(db, row)


def _split_share_title(description: str, share: str) -> str:
    base = description.strip()
    title = f"{base} · {share}"
    return title[:240]


@router.post("/expenses/split", response_model=list[ExpenseOut], status_code=201)
def create_split_expense(
    body: ExpenseSplitCreate,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    """Book one charge as one trail line with a company share and a staff refund share."""
    require_feature(db, profile_id, "projects")
    project = _project(db, profile_id, body.project_id)
    if not project:
        raise HTTPException(400, "Expense must sit on a project file")
    company_amount = _money(body.company_amount)
    staff_amount = _money(body.staff_amount)
    if company_amount <= 0 or staff_amount <= 0:
        raise HTTPException(400, "Company and staff shares must each be greater than zero")
    _ledger(db, profile_id, body.company_ledger_id, expect_type="expense")
    _ledger(db, profile_id, body.staff_ledger_id, expect_type="expense")
    staff_id = assert_refund_staff(db, profile_id, body.staff_id)
    supplier = _assert_supplier(db, profile_id, body.supplier_id)
    vendor = (supplier.name if supplier else None) or _clean_vendor(body.vendor_name)
    when = body.incurred_on or date.today()
    description = body.description.strip()
    shares = (
        (_split_share_title(description, "Company"), company_amount, body.company_ledger_id, False, None),
        (_split_share_title(description, "Staff"), staff_amount, body.staff_ledger_id, True, staff_id),
    )
    created: list[PracticeExpense] = []
    for title, amount, ledger_id, is_refund, owed_to in shares:
        row = PracticeExpense(
            user_profile_id=profile_id,
            project_id=project.id,
            ledger_id=ledger_id,
            supplier_id=supplier.id if supplier else None,
            description=title,
            vendor_name=vendor,
            amount=amount,
            quantity=Decimal("1.00"),
            unit_amount=amount,
            incurred_on=when,
            notes=None,
            is_refund=is_refund,
            staff_id=owed_to,
            refund_paid=False,
            refund_paid_on=None,
        )
        db.add(row)
        db.flush()
        created.append(row)
    company_row, staff_row = created
    _trail(
        db,
        profile_id,
        project.id,
        EntryType.EXPENSE.value,
        description,
        _expense_trail_body(vendor, None, None, None),
        company_amount + staff_amount,
        expense_id=company_row.id,
        paired_expense_id=staff_row.id,
        occurred_on=when,
    )
    db.commit()
    for row in created:
        db.refresh(row)
    return [_expense_out(db, row) for row in created]


@router.patch("/expenses/{expense_id}", response_model=ExpenseOut)
def update_expense(
    expense_id: int,
    body: ExpenseUpdate,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    require_feature(db, profile_id, "projects")
    row = (
        db.query(PracticeExpense)
        .filter(
            PracticeExpense.id == expense_id,
            PracticeExpense.user_profile_id == profile_id,
        )
        .first()
    )
    if not row:
        raise HTTPException(404, "Expense not found")
    data = body.model_dump(exclude_unset=True)
    if "ledger_id" in data and data["ledger_id"] is not None:
        _ledger(db, profile_id, data["ledger_id"], expect_type="expense")
    if "description" in data and data["description"] is not None:
        data["description"] = data["description"].strip()
    if "supplier_id" in data:
        supplier = _assert_supplier(db, profile_id, data["supplier_id"])
        data["supplier_id"] = supplier.id if supplier else None
        if supplier:
            data["vendor_name"] = supplier.name
        elif "vendor_name" not in data:
            data["vendor_name"] = None
    if "vendor_name" in data and "supplier_id" not in data:
        data["vendor_name"] = _clean_vendor(data["vendor_name"])
    if "notes" in data and data["notes"] is not None:
        data["notes"] = data["notes"].strip() or None
    if any(key in data for key in ("quantity", "unit_amount", "amount")):
        if "unit_amount" in data:
            quantity, unit_amount, amount = expense_amounts(
                data.get("quantity", row.quantity),
                data.get("unit_amount"),
                None,
            )
        elif "quantity" in data:
            quantity, unit_amount, amount = expense_amounts(
                data.get("quantity"),
                row.unit_amount,
                None,
            )
        else:
            quantity, unit_amount, amount = expense_amounts(row.quantity, None, data.get("amount"))
        data["quantity"] = quantity
        data["unit_amount"] = unit_amount
        data["amount"] = amount
    data.update(merge_refund(row, data, clear_staff=True, db=db, profile_id=profile_id))
    for key, value in data.items():
        setattr(row, key, value)
    _sync_expense_trail(db, profile_id, row)
    project = db.get(PracticeProject, row.project_id)
    if project:
        project.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(row)
    return _expense_out(db, row)


def _travel_out(db: Session, row: PracticeTravel) -> TravelOut:
    staff = db.get(PracticeStaff, row.staff_id)
    led = db.get(PracticeLedger, row.ledger_id)
    return TravelOut(
        id=row.id,
        project_id=row.project_id,
        staff_id=row.staff_id,
        staff_name=staff.name if staff else None,
        ledger_id=row.ledger_id,
        ledger_name=led.name if led else None,
        km=_money(row.km),
        price_per_litre=to_decimal(row.price_per_litre),
        amount=_money(row.amount),
        occurred_on=row.occurred_on,
        notes=row.notes,
        is_refund=bool(getattr(row, "is_refund", False)),
        refund_paid=bool(getattr(row, "refund_paid", False)),
        refund_paid_on=getattr(row, "refund_paid_on", None),
        created_at=row.created_at,
    )


def _travel_trail_body(km, price_per_litre, notes: str | None) -> str | None:
    bits = [
        f"{to_decimal(km)} km",
        f"R {to_decimal(price_per_litre)}/L" if to_decimal(price_per_litre) > 0 else None,
        (notes or "").strip() or None,
    ]
    return " · ".join(x for x in bits if x) or None


def _sync_travel_trail(db: Session, profile_id: int, row: PracticeTravel) -> None:
    trail = (
        db.query(PracticeEntry)
        .filter(
            PracticeEntry.user_profile_id == profile_id,
            PracticeEntry.travel_id == row.id,
        )
        .first()
    )
    if not trail:
        return
    staff = db.get(PracticeStaff, row.staff_id)
    trail.title = f"Travel · {staff.name if staff else 'Staff'}"
    trail.body = _travel_trail_body(row.km, row.price_per_litre, row.notes)
    trail.amount = row.amount
    trail.occurred_on = row.occurred_on


@router.get("/travels", response_model=list[TravelOut])
def list_travels(
    project_id: int | None = Query(default=None),
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    require_feature(db, profile_id, "projects")
    q = db.query(PracticeTravel).filter(PracticeTravel.user_profile_id == profile_id)
    if project_id is not None:
        q = q.filter(PracticeTravel.project_id == project_id)
    return [_travel_out(db, r) for r in q.order_by(PracticeTravel.occurred_on.desc(), PracticeTravel.id.desc()).all()]


@router.post("/travels", response_model=TravelOut, status_code=201)
def create_travel(
    body: TravelCreate,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    require_feature(db, profile_id, "projects")
    project = _project(db, profile_id, body.project_id)
    if not project:
        raise HTTPException(400, "Travel must sit on a project file")
    staff = (
        db.query(PracticeStaff)
        .filter(PracticeStaff.id == body.staff_id, PracticeStaff.user_profile_id == profile_id)
        .first()
    )
    if not staff:
        raise HTTPException(404, "Staff member not found")
    _ledger(db, profile_id, body.ledger_id, expect_type="expense")
    km = to_decimal(body.km)
    price = to_decimal(body.price_per_litre)
    amount = _money(body.amount)
    if km < 0:
        raise HTTPException(400, "Mileage cannot be negative")
    if price < 0:
        raise HTTPException(400, "Price per litre cannot be negative")
    if amount < 0:
        raise HTTPException(400, "Amount paid cannot be negative")
    flags = resolve_refund(
        is_refund=bool(body.is_refund),
        staff_id=staff.id,
        refund_paid=False,
        refund_paid_on=None,
        clear_staff=False,
    )
    row = PracticeTravel(
        user_profile_id=profile_id,
        project_id=body.project_id,
        staff_id=staff.id,
        ledger_id=body.ledger_id,
        km=km,
        price_per_litre=price,
        amount=amount,
        occurred_on=body.occurred_on or date.today(),
        notes=(body.notes or "").strip() or None,
        is_refund=flags["is_refund"],
        refund_paid=flags["refund_paid"],
        refund_paid_on=flags["refund_paid_on"],
    )
    db.add(row)
    db.flush()
    _trail(
        db,
        profile_id,
        project.id,
        EntryType.TRAVEL.value,
        f"Travel · {staff.name}",
        _travel_trail_body(km, price, row.notes),
        amount,
        travel_id=row.id,
        occurred_on=row.occurred_on,
    )
    project.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(row)
    return _travel_out(db, row)


@router.patch("/travels/{travel_id}", response_model=TravelOut)
def update_travel(
    travel_id: int,
    body: TravelUpdate,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    require_feature(db, profile_id, "projects")
    row = (
        db.query(PracticeTravel)
        .filter(PracticeTravel.id == travel_id, PracticeTravel.user_profile_id == profile_id)
        .first()
    )
    if not row:
        raise HTTPException(404, "Travel line not found")
    data = body.model_dump(exclude_unset=True)
    if "staff_id" in data and data["staff_id"] is not None:
        staff = (
            db.query(PracticeStaff)
            .filter(PracticeStaff.id == data["staff_id"], PracticeStaff.user_profile_id == profile_id)
            .first()
        )
        if not staff:
            raise HTTPException(404, "Staff member not found")
    if "ledger_id" in data and data["ledger_id"] is not None:
        _ledger(db, profile_id, data["ledger_id"], expect_type="expense")
    if "km" in data and data["km"] is not None:
        data["km"] = to_decimal(data["km"])
        if data["km"] < 0:
            raise HTTPException(400, "Mileage cannot be negative")
    if "price_per_litre" in data and data["price_per_litre"] is not None:
        data["price_per_litre"] = to_decimal(data["price_per_litre"])
        if data["price_per_litre"] < 0:
            raise HTTPException(400, "Price per litre cannot be negative")
    if "amount" in data and data["amount"] is not None:
        data["amount"] = _money(data["amount"])
        if data["amount"] < 0:
            raise HTTPException(400, "Amount paid cannot be negative")
    if "notes" in data and data["notes"] is not None:
        data["notes"] = data["notes"].strip() or None
    data.update(merge_refund(row, data, clear_staff=False, db=db, profile_id=profile_id))
    for key, value in data.items():
        setattr(row, key, value)
    _sync_travel_trail(db, profile_id, row)
    project = db.get(PracticeProject, row.project_id)
    if project:
        project.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(row)
    return _travel_out(db, row)


def _supplier_spend(db: Session, profile_id: int, party_id: int):
    require_feature(db, profile_id, "projects")
    party = _party(db, profile_id, party_id)
    if not party:
        raise HTTPException(404, "Supplier not found")
    if party.kind != PartyKind.SUPPLIER.value:
        raise HTTPException(400, "Spend statements are for suppliers")
    rows = (
        db.query(PracticeExpense)
        .filter(
            PracticeExpense.user_profile_id == profile_id,
            PracticeExpense.supplier_id == party.id,
            PracticeExpense.is_archived.is_(False),
        )
        .order_by(PracticeExpense.incurred_on.asc(), PracticeExpense.id.asc())
        .all()
    )
    expenses = [_expense_out(db, r) for r in rows]
    spent = sum((_money(r.amount) for r in rows), Decimal("0.00"))
    return party, expenses, _money(spent)


@router.get("/parties/{party_id}/account-statement", response_model=ClientStatementOut)
def client_account_statement(
    party_id: int,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    """Invoices on this client, oldest first, and the receipts allocated to them.

    A receipt linked to several invoices uses the same split as the invoice
    itself, so each coloured line is that invoice's slice only. Supplier
    spend stays on the supplier statement.
    """
    require_feature(db, profile_id, "invoices")
    party = _party(db, profile_id, party_id)
    if party is None:
        raise HTTPException(404, "Client not found")
    if party.kind != PartyKind.CLIENT.value:
        raise HTTPException(400, "Account statements are for clients")

    documents = (
        db.query(PracticeDocument)
        .filter(
            PracticeDocument.user_profile_id == profile_id,
            PracticeDocument.kind == DocumentKind.INVOICE.value,
        )
        .all()
    )
    amounts = {
        row.id: _money(row.amount)
        for row in documents
        if row.status != DocumentStatus.VOID.value and row.id is not None
    }
    payments = (
        db.query(PracticeEntry)
        .filter(
            PracticeEntry.user_profile_id == profile_id,
            PracticeEntry.entry_type == EntryType.PAYMENT.value,
        )
        .order_by(PracticeEntry.occurred_on.asc(), PracticeEntry.id.asc())
        .all()
    )
    credits = {invoice_id: Decimal("0.00") for invoice_id in amounts}
    applied_by_payment: dict[int, list[tuple[int, Decimal]]] = {}
    for pay in payments:
        applied_by_payment[pay.id] = _credit_receipt(
            amounts, credits, _money(pay.amount or 0), payment_invoice_ids(pay)
        )

    client_rows = [
        row
        for row in documents
        if row.party_id == party.id and not row.is_archived and row.id is not None
    ]
    client_rows.sort(key=lambda row: (row.issued_on is None, row.issued_on or date.min, row.id))
    client_ids = {row.id for row in client_rows}
    shown_payments = [
        pay for pay in payments if client_ids.intersection(payment_invoice_ids(pay))
    ]

    project_ids = {row.project_id for row in client_rows if row.project_id}
    project_ids.update(pay.project_id for pay in shown_payments if pay.project_id)
    project_names: dict[int, str] = {}
    if project_ids:
        for project in (
            db.query(PracticeProject)
            .filter(
                PracticeProject.user_profile_id == profile_id,
                PracticeProject.id.in_(project_ids),
            )
            .all()
        ):
            project_names[project.id] = project.name
    number_of = {row.id: row.number for row in documents if row.id is not None}

    invoice_outs: list[ClientStatementInvoice] = []
    invoiced = Decimal("0.00")
    paid_total = Decimal("0.00")
    outstanding = Decimal("0.00")
    for row in client_rows:
        due = _money(row.amount)
        cancelled = row.status == DocumentStatus.VOID.value
        if cancelled:
            paid = Decimal("0.00")
            balance = Decimal("0.00")
            marked = False
        else:
            paid = _money(credits.get(row.id, 0))
            if row.status == DocumentStatus.PAID.value and paid <= 0:
                marked = True
                paid = due
                balance = Decimal("0.00")
            else:
                marked = False
                balance = due - paid
                if balance < 0:
                    balance = Decimal("0.00")
                balance = _money(balance)
            invoiced = _money(invoiced + due)
            paid_total = _money(paid_total + paid)
            outstanding = _money(outstanding + balance)
        invoice_outs.append(
            ClientStatementInvoice(
                id=row.id,
                number=row.number,
                title=row.title or "",
                issued_on=row.issued_on,
                project_id=row.project_id,
                project_name=project_names.get(row.project_id) if row.project_id else None,
                status=row.status,
                cancelled=cancelled,
                marked_paid=marked,
                amount=due,
                amount_paid=paid,
                balance=balance,
            )
        )

    payment_outs: list[ClientStatementPayment] = []
    for pay in shown_payments:
        slices: list[ClientStatementAllocation] = []
        placed_here = Decimal("0.00")
        for linked_id, take in applied_by_payment.get(pay.id, []):
            if take <= 0 or linked_id not in client_ids:
                continue
            slices.append(
                ClientStatementAllocation(
                    invoice_id=linked_id,
                    invoice_number=number_of.get(linked_id) or "",
                    amount=_money(take),
                )
            )
            placed_here = _money(placed_here + take)
        gross = _money(pay.amount or 0)
        elsewhere = gross - placed_here
        if elsewhere < 0:
            elsewhere = Decimal("0.00")
        when = pay.occurred_on
        if when is None and pay.created_at is not None:
            when = pay.created_at.date()
        payment_outs.append(
            ClientStatementPayment(
                id=pay.id,
                occurred_on=when,
                title=pay.title or "Payment",
                note=(pay.body or "").strip() or None,
                project_id=pay.project_id,
                project_name=project_names.get(pay.project_id) if pay.project_id else None,
                amount=gross,
                allocations=slices,
                elsewhere=_money(elsewhere),
            )
        )

    invoice_days = [row.issued_on for row in client_rows if row.issued_on]
    activity = list(invoice_days)
    activity.extend(pay.occurred_on for pay in payment_outs if pay.occurred_on)
    return ClientStatementOut(
        client_id=party.id,
        client_name=party.name,
        opened_on=min(invoice_days) if invoice_days else None,
        closed_on=max(activity) if activity else None,
        invoices=invoice_outs,
        payments=payment_outs,
        totals=ClientStatementTotals(
            invoiced=invoiced,
            paid=paid_total,
            balance=outstanding,
            invoice_count=len(invoice_outs),
            payment_count=len(payment_outs),
        ),
    )


@router.get("/parties/{party_id}/statement", response_model=SupplierStatementOut)
def supplier_statement(
    party_id: int,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    party, expenses, spent = _supplier_spend(db, profile_id, party_id)
    return SupplierStatementOut(
        party=PartyOut.model_validate(party),
        expenses=expenses,
        totals=SupplierSpendTotals(spent=spent, count=len(expenses)),
    )


@router.get("/parties/{party_id}/statement/pdf")
def supplier_statement_pdf(
    party_id: int,
    db: Session = Depends(get_db),
    profile: UserProfile = Depends(get_active_profile),
):
    party, expenses, spent = _supplier_spend(db, profile.id, party_id)
    from app.modules.practice.document_pdf import generate_supplier_statement_pdf

    logo, _src = resolve_logo_path(db, profile)
    pdf_bytes = generate_supplier_statement_pdf(
        supplier=PartyOut.model_validate(party).model_dump(),
        expenses=[e.model_dump() for e in expenses],
        spent=spent,
        currency=profile.currency or "ZAR",
        logo_path=str(logo) if logo else None,
        issuer=_issuer_card(db, profile).model_dump(),
    )
    safe = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in (party.name or "supplier"))[:60]
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="supplier_statement_{safe}.pdf"'},
    )


@router.get("/projects/{project_id}/statement", response_model=ProjectStatementOut)
def project_statement(
    project_id: int,
    db: Session = Depends(get_db),
    profile: UserProfile = Depends(get_active_profile),
):
    require_feature(db, profile.id, "projects")
    project = _project(db, profile.id, project_id)
    if not project:
        raise HTTPException(404, "Project not found")

    notes = (
        db.query(PracticeEntry)
        .filter(
            PracticeEntry.user_profile_id == profile.id,
            PracticeEntry.project_id == project_id,
            PracticeEntry.entry_type == EntryType.NOTE.value,
        )
        .order_by(PracticeEntry.occurred_on.asc(), PracticeEntry.id.asc())
        .all()
    )
    quotes = (
        db.query(PracticeDocument)
        .filter(
            PracticeDocument.user_profile_id == profile.id,
            PracticeDocument.project_id == project_id,
            PracticeDocument.kind == DocumentKind.QUOTE.value,
            PracticeDocument.is_archived.is_(False),
        )
        .order_by(PracticeDocument.issued_on.asc(), PracticeDocument.id.asc())
        .all()
    )
    invoices = (
        db.query(PracticeDocument)
        .filter(
            PracticeDocument.user_profile_id == profile.id,
            PracticeDocument.project_id == project_id,
            PracticeDocument.kind == DocumentKind.INVOICE.value,
            PracticeDocument.is_archived.is_(False),
            PracticeDocument.status != DocumentStatus.VOID.value,
        )
        .order_by(PracticeDocument.issued_on.asc(), PracticeDocument.id.asc())
        .all()
    )
    refresh_invoice_settlement(db, profile.id)
    expenses = (
        db.query(PracticeExpense)
        .filter(
            PracticeExpense.user_profile_id == profile.id,
            PracticeExpense.project_id == project_id,
            PracticeExpense.is_archived.is_(False),
        )
        .order_by(PracticeExpense.incurred_on.asc(), PracticeExpense.id.asc())
        .all()
    )

    payments = (
        db.query(PracticeEntry)
        .filter(
            PracticeEntry.user_profile_id == profile.id,
            PracticeEntry.project_id == project_id,
            PracticeEntry.entry_type == EntryType.PAYMENT.value,
        )
        .order_by(PracticeEntry.occurred_on.asc(), PracticeEntry.id.asc())
        .all()
    )
    wages = (
        db.query(PracticeWage)
        .filter(
            PracticeWage.user_profile_id == profile.id,
            PracticeWage.project_id == project_id,
        )
        .order_by(PracticeWage.occurred_on.asc(), PracticeWage.id.asc())
        .all()
    )
    travels = (
        db.query(PracticeTravel)
        .filter(
            PracticeTravel.user_profile_id == profile.id,
            PracticeTravel.project_id == project_id,
        )
        .order_by(PracticeTravel.occurred_on.asc(), PracticeTravel.id.asc())
        .all()
    )

    q_total = sum((_money(d.amount) for d in quotes), Decimal("0.00"))
    i_total = sum((_money(d.amount) for d in invoices), Decimal("0.00"))
    e_total = sum((_money(e.amount) for e in expenses), Decimal("0.00"))
    p_total = sum((_money(p.amount or 0) for p in payments), Decimal("0.00"))
    w_total = sum((_money(w.amount) for w in wages), Decimal("0.00"))
    issuer = resolve_issuer(db, profile)

    from app.modules.practice.staff import _wage_out

    return ProjectStatementOut(
        project=ProjectOut(
            id=project.id,
            client_id=project.client_id,
            client_name=project.client.name if project.client else None,
            name=project.name,
            reference=project.reference,
            status=project.status,
            started_on=project.started_on,
            due_on=project.due_on,
            summary=project.summary,
            is_archived=project.is_archived,
            entry_count=len(notes) + len(quotes) + len(invoices) + len(expenses) + len(payments) + len(wages),
            created_at=project.created_at,
            updated_at=project.updated_at,
        ),
        notes=[EntryOut.model_validate(n) for n in notes],
        quotes=[_document_out(db, d) for d in quotes],
        invoices=[_document_out(db, d) for d in invoices],
        expenses=[_expense_out(db, e) for e in expenses],
        payments=[EntryOut.model_validate(p) for p in payments],
        wages=[_wage_out(db, w) for w in wages],
        travels=[_travel_out(db, t) for t in travels],
        totals=StatementTotals(
            quotes=_money(q_total),
            invoices=_money(i_total),
            expenses=_money(e_total),
            wages=_money(w_total),
            net=_money(i_total - e_total),
            payments=_money(p_total),
        ),
        currency=profile.currency or "ZAR",
        has_logo=resolve_logo_path(db, profile)[0] is not None,
        company_name=(issuer.name if issuer else None) or profile.name,
    )
