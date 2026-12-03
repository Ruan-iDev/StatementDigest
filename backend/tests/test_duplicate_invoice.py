"""Duplicating an invoice makes a new unpaid draft and leaves the original alone."""

from datetime import date, datetime
from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import UserProfile
from app.modules.practice.commerce import duplicate_invoice, update_document
from app.modules.practice.schemas import DocumentLineIn, DocumentUpdate
from app.modules.practice.models import (
    PracticeDocument,
    PracticeDocumentLine,
    PracticeEntry,
    PracticeLedger,
    PracticeProject,
    PracticeSettings,
    PracticeTemplate,
)


def _session():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(
        bind=engine,
        tables=[
            UserProfile.__table__,
            PracticeSettings.__table__,
            PracticeTemplate.__table__,
            PracticeProject.__table__,
            PracticeLedger.__table__,
            PracticeDocument.__table__,
            PracticeDocumentLine.__table__,
            PracticeEntry.__table__,
        ],
    )
    db = sessionmaker(bind=engine)()
    profile = UserProfile(name="Test")
    db.add(profile)
    db.flush()
    project = PracticeProject(
        user_profile_id=profile.id,
        name="Kitchen",
        status="open",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add(project)
    db.flush()
    ledger = PracticeLedger(
        user_profile_id=profile.id,
        name="Sales",
        type="income",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add(ledger)
    db.flush()
    db.add(
        PracticeSettings(
            user_profile_id=profile.id,
            work_flow_enabled=True,
            vat_enabled=False,
            vat_rate=Decimal("15"),
            updated_at=datetime.utcnow(),
        )
    )
    db.add(
        PracticeTemplate(
            user_profile_id=profile.id,
            kind="invoice",
            number_prefix="INV",
            number_width=4,
            number_next=2,
            updated_at=datetime.utcnow(),
        )
    )
    quote = PracticeDocument(
        user_profile_id=profile.id,
        kind="quote",
        number="QTE-0001",
        title="Kitchen quote",
        amount=Decimal("250.00"),
        status="invoiced",
    )
    db.add(quote)
    db.flush()
    invoice = PracticeDocument(
        user_profile_id=profile.id,
        kind="invoice",
        number="INV-0001",
        title="Kitchen fit-out",
        amount=Decimal("250.00"),
        subtotal=Decimal("250.00"),
        vat_amount=Decimal("0.00"),
        issued_on=date(2026, 3, 1),
        project_id=project.id,
        income_ledger_id=ledger.id,
        source_quote_id=quote.id,
        status="paid",
        notes="Site notes",
        notes_json=[{"type": "text", "body": "Call before arrival"}],
    )
    bare = PracticeDocument(
        user_profile_id=profile.id,
        kind="invoice",
        number="UNNUMBERED",
        title="No ledger",
        amount=Decimal("10.00"),
        status="draft",
    )
    db.add_all([invoice, bare])
    db.flush()
    invoice.lines.append(
        PracticeDocumentLine(
            item="Doors",
            description="Pair of doors",
            quantity=Decimal("2.00"),
            unit_price=Decimal("100.00"),
            amount=Decimal("200.00"),
            sort_order=0,
        )
    )
    invoice.lines.append(
        PracticeDocumentLine(
            item="Labour",
            description="Hang and fit",
            quantity=Decimal("1.00"),
            unit_price=Decimal("50.00"),
            amount=Decimal("50.00"),
            sort_order=1,
        )
    )
    payment = PracticeEntry(
        user_profile_id=profile.id,
        project_id=project.id,
        entry_type="payment",
        title="Payment · INV-0001",
        amount=Decimal("250.00"),
        document_id=invoice.id,
        document_ids=[invoice.id],
        occurred_on=date(2026, 3, 4),
        created_at=datetime.utcnow(),
    )
    original_trail = PracticeEntry(
        user_profile_id=profile.id,
        project_id=project.id,
        entry_type="invoice",
        title="Invoice INV-0001",
        amount=Decimal("250.00"),
        document_id=invoice.id,
        occurred_on=date(2026, 3, 1),
        created_at=datetime.utcnow(),
    )
    db.add_all([payment, original_trail])
    db.commit()
    return db, profile, project, ledger, invoice, payment, original_trail, bare


def test_duplicate_invoice_is_a_new_unpaid_draft_and_keeps_the_original_payment():
    db, profile, project, ledger, invoice, payment, original_trail, _bare = _session()

    copy = duplicate_invoice(invoice.id, db, profile.id)

    assert copy.id != invoice.id
    assert copy.number == "INV-0002"
    assert copy.kind == "invoice"
    assert copy.status == "draft"
    assert copy.title == "Kitchen fit-out"
    assert copy.project_id == project.id
    assert copy.income_ledger_id == ledger.id
    assert copy.income_ledger_name == "Sales"
    assert copy.source_quote_id is None
    assert copy.issued_on == date.today()
    assert copy.notes == "Site notes"
    assert copy.notes_json == [{"type": "text", "body": "Call before arrival"}]
    assert copy.subtotal == Decimal("250.00")
    assert copy.amount == Decimal("250.00")
    assert copy.amount_paid == Decimal("0.00")
    assert copy.balance == Decimal("250.00")
    assert [(ln.item, ln.description, ln.quantity, ln.unit_price, ln.amount) for ln in copy.lines] == [
        ("Doors", "Pair of doors", Decimal("2.00"), Decimal("100.00"), Decimal("200.00")),
        ("Labour", "Hang and fit", Decimal("1.00"), Decimal("50.00"), Decimal("50.00")),
    ]

    original = db.get(PracticeDocument, invoice.id)
    assert original is not None
    assert original.number == "INV-0001"
    assert original.status == "paid"
    assert original.source_quote_id is not None
    receipt = db.get(PracticeEntry, payment.id)
    assert receipt is not None
    assert receipt.document_id == invoice.id
    assert receipt.document_ids == [invoice.id]
    assert db.get(PracticeEntry, original_trail.id) is not None

    trail = (
        db.query(PracticeEntry)
        .filter(PracticeEntry.document_id == copy.id, PracticeEntry.entry_type == "invoice")
        .one()
    )
    assert trail.project_id == project.id
    assert trail.title == "Invoice INV-0002"
    assert trail.amount == Decimal("250.00")


def test_editing_a_duplicated_invoice_updates_the_paper_trail():
    db, profile, _project, _ledger, invoice, payment, original_trail, _bare = _session()
    copy = duplicate_invoice(invoice.id, db, profile.id)

    updated = update_document(
        copy.id,
        DocumentUpdate(
            title="Material deposit",
            lines=[
                DocumentLineIn(
                    item="Doors",
                    description="Pair of doors",
                    quantity=Decimal("2"),
                    unit_price=Decimal("300"),
                )
            ],
        ),
        db,
        profile.id,
    )

    assert updated.amount == Decimal("600.00")
    trail = (
        db.query(PracticeEntry)
        .filter(PracticeEntry.document_id == copy.id, PracticeEntry.entry_type == "invoice")
        .one()
    )
    assert trail.title == "Invoice INV-0002"
    assert trail.body == "Material deposit"
    assert trail.amount == Decimal("600.00")
    original = db.get(PracticeEntry, original_trail.id)
    assert original is not None
    assert original.amount == Decimal("250.00")
    assert original.title == "Invoice INV-0001"
    receipt = db.get(PracticeEntry, payment.id)
    assert receipt is not None
    assert receipt.amount == Decimal("250.00")
    assert receipt.document_id == invoice.id


def test_duplicate_invoice_refuses_a_missing_sales_ledger():
    db, profile, _project, _ledger, _invoice, _payment, _trail, bare = _session()
    before = db.query(PracticeDocument).count()

    with pytest.raises(HTTPException) as raised:
        duplicate_invoice(bare.id, db, profile.id)

    assert raised.value.status_code == 400
    assert db.query(PracticeDocument).count() == before
