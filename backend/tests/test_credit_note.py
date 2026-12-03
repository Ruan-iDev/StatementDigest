"""An invoice is cancelled with a credit note. It stays on file and leaves the totals."""

from datetime import date
from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import UserProfile
from app.modules.practice.commerce import (
    _paid_and_balance,
    credit_invoice,
    project_statement,
    update_document,
)
from app.modules.practice.document_pdf import generate_document_pdf
from app.modules.practice.models import (
    DocumentStatus,
    PracticeDocument,
    PracticeDocumentLine,
    PracticeEntry,
    PracticeParty,
    PracticeExpense,
    PracticeLedger,
    PracticeProject,
    PracticeSettings,
    PracticeStaff,
    PracticeTravel,
    PracticeWage,
)
from app.modules.practice.overview import build_workflow_report
from app.modules.practice.schemas import DocumentUpdate


def _books():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(
        bind=engine,
        tables=[
            UserProfile.__table__,
            PracticeSettings.__table__,
            PracticeLedger.__table__,
            PracticeProject.__table__,
            PracticeDocument.__table__,
            PracticeDocumentLine.__table__,
            PracticeParty.__table__,
            PracticeEntry.__table__,
            PracticeExpense.__table__,
            PracticeStaff.__table__,
            PracticeWage.__table__,
            PracticeTravel.__table__,
        ],
    )
    db = sessionmaker(bind=engine, autoflush=False)()
    profile = UserProfile(name="Books", fy_start_month=3, currency="ZAR")
    db.add(profile)
    db.flush()
    sales = PracticeLedger(user_profile_id=profile.id, name="Sales", type="income")
    db.add(sales)
    db.flush()
    project = PracticeProject(user_profile_id=profile.id, name="Gazebo Bar", status="open")
    db.add(project)
    db.flush()
    live = PracticeDocument(
        user_profile_id=profile.id,
        kind="invoice",
        number="INV-LIVE",
        title="Still billed",
        amount=Decimal("100.00"),
        issued_on=date(2026, 9, 2),
        project_id=project.id,
        income_ledger_id=sales.id,
        status="draft",
    )
    cancel = PracticeDocument(
        user_profile_id=profile.id,
        kind="invoice",
        number="INV-CANCEL",
        title="To cancel",
        amount=Decimal("50.00"),
        issued_on=date(2026, 9, 10),
        project_id=project.id,
        income_ledger_id=sales.id,
        status="sent",
    )
    quote = PracticeDocument(
        user_profile_id=profile.id,
        kind="quote",
        number="QTE-1",
        title="Not an invoice",
        amount=Decimal("80.00"),
        issued_on=date(2026, 9, 1),
        status="draft",
    )
    db.add_all([live, cancel, quote])
    db.flush()
    db.add(
        PracticeEntry(
            user_profile_id=profile.id,
            project_id=project.id,
            entry_type="invoice",
            title="Invoice INV-CANCEL",
            body="To cancel",
            amount=Decimal("50.00"),
            document_id=cancel.id,
            occurred_on=date(2026, 9, 10),
        )
    )
    db.add(
        PracticeEntry(
            user_profile_id=profile.id,
            project_id=project.id,
            entry_type="payment",
            title="Payment · INV-CANCEL",
            amount=Decimal("20.00"),
            document_id=cancel.id,
            document_ids=[cancel.id],
            ledger_id=sales.id,
            occurred_on=date(2026, 9, 12),
        )
    )
    db.flush()
    return db, profile, project, cancel


def test_credit_note_cancels_the_invoice_and_keeps_the_row():
    db, profile, _project, cancel = _books()
    row = credit_invoice(db, profile.id, cancel.id, "  Client stopped the work  ")
    db.flush()
    assert row.id == cancel.id
    assert row.status == DocumentStatus.VOID.value
    assert row.credit_reason == "Client stopped the work"
    assert row.amount == Decimal("50.00")
    assert db.query(PracticeDocument).filter(PracticeDocument.id == cancel.id).count() == 1
    trail = (
        db.query(PracticeEntry)
        .filter(PracticeEntry.document_id == cancel.id, PracticeEntry.entry_type == "invoice")
        .one()
    )
    assert trail.amount == Decimal("50.00")
    payment = (
        db.query(PracticeEntry)
        .filter(PracticeEntry.document_id == cancel.id, PracticeEntry.entry_type == "payment")
        .one()
    )
    assert payment.amount == Decimal("20.00")


def test_credit_note_requires_a_reason_and_an_invoice():
    db, profile, _project, cancel = _books()
    quote = db.query(PracticeDocument).filter(PracticeDocument.kind == "quote").one()
    with pytest.raises(HTTPException) as empty:
        credit_invoice(db, profile.id, cancel.id, "   ")
    assert empty.value.status_code == 400
    with pytest.raises(HTTPException) as wrong:
        credit_invoice(db, profile.id, quote.id, "Not this one")
    assert wrong.value.status_code == 404
    credit_invoice(db, profile.id, cancel.id, "Raised in error")
    with pytest.raises(HTTPException) as again:
        credit_invoice(db, profile.id, cancel.id, "Again")
    assert again.value.status_code == 400
    assert "already cancelled" in again.value.detail


def test_a_cancelled_invoice_cannot_be_saved_back_to_life():
    db, profile, _project, cancel = _books()
    credit_invoice(db, profile.id, cancel.id, "Raised in error")
    db.flush()
    with pytest.raises(HTTPException) as saved:
        update_document(cancel.id, DocumentUpdate(title="Revived", status="draft"), db, profile.id)
    assert saved.value.status_code == 400
    db.refresh(cancel)
    assert cancel.status == DocumentStatus.VOID.value
    assert cancel.title == "To cancel"


def test_cancelled_invoice_leaves_report_and_statement_totals(monkeypatch):
    db, profile, project, cancel = _books()
    monkeypatch.setattr("app.modules.practice.commerce.require_feature", lambda *args, **kwargs: None)
    credit_invoice(db, profile.id, cancel.id, "Raised in error")
    db.flush()
    report = build_workflow_report(db, profile, fy_start_year=2026)
    assert report.totals.invoices == Decimal("100.00")
    assert all(line.number != "INV-CANCEL" for line in report.invoices)
    assert report.pl.income_total == Decimal("120.00")
    statement = project_statement(project.id, db, profile)
    assert statement.totals.invoices == Decimal("100.00")
    assert [row.number for row in statement.invoices] == ["INV-LIVE"]
    paid, balance = _paid_and_balance(db, cancel)
    assert paid == Decimal("0.00")
    assert balance == Decimal("0.00")


def test_cancelled_invoice_pdf_names_the_reason():
    from types import SimpleNamespace

    line = SimpleNamespace(
        item="Labour",
        description="Install",
        quantity=Decimal("1"),
        unit_price=Decimal("50.00"),
        amount=Decimal("50.00"),
    )
    doc = SimpleNamespace(
        kind="invoice",
        number="INV-CANCEL",
        title="To cancel",
        status="void",
        issued_on=date(2026, 9, 10),
        issuer_snapshot={"name": "Flow Test"},
        client_snapshot={"name": "Client Co"},
        lines=[line],
        vat_enabled=False,
        subtotal=Decimal("50.00"),
        vat_amount=Decimal("0"),
        vat_rate=Decimal("0"),
        amount=Decimal("50.00"),
        bank_snapshot=None,
        disclaimer_snapshot=None,
        notes_json=None,
        notes=None,
        credit_reason="Client stopped the work",
    )
    pdf_bytes = generate_document_pdf(
        doc,
        currency="ZAR",
        payments=[(date(2026, 9, 12), Decimal("20.00"))],
        balance_due=Decimal("30.00"),
    )
    import pypdfium2 as pdfium

    pdf = pdfium.PdfDocument(pdf_bytes)
    try:
        text = "".join(pdf[i].get_textpage().get_text_bounded() for i in range(len(pdf)))
    finally:
        pdf.close()
    assert "CANCELLED" in text
    assert "Client stopped the work" in text
    assert "PAID" not in text
    assert "Thank you" not in text
    assert "Balance due" not in text and "Due" not in text
