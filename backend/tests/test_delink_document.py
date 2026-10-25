"""Delinking a quote or invoice takes it off the paper trail and leaves the document."""

from datetime import datetime
from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import UserProfile
from app.modules.practice.api import add_entry, delink_entry, update_entry
from app.modules.practice.models import (
    PracticeDocument,
    PracticeEntry,
    PracticeProject,
    PracticeSettings,
)
from app.modules.practice.schemas import EntryCreate, EntryUpdate


def _session():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(
        bind=engine,
        tables=[
            UserProfile.__table__,
            PracticeSettings.__table__,
            PracticeProject.__table__,
            PracticeDocument.__table__,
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
    other = PracticeProject(
        user_profile_id=profile.id,
        name="Other",
        status="open",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add_all([project, other])
    db.flush()
    db.add(
        PracticeSettings(
            user_profile_id=profile.id,
            quotes_enabled=True,
            invoices_enabled=True,
            projects_enabled=True,
            updated_at=datetime.utcnow(),
        )
    )
    invoice = PracticeDocument(
        user_profile_id=profile.id,
        kind="invoice",
        number="INV-0001",
        title="Kitchen",
        amount=Decimal("100.00"),
        project_id=project.id,
        status="paid",
    )
    quote = PracticeDocument(
        user_profile_id=profile.id,
        kind="quote",
        number="QTE-0001",
        title="Kitchen",
        amount=Decimal("100.00"),
        project_id=project.id,
        status="draft",
    )
    moved = PracticeDocument(
        user_profile_id=profile.id,
        kind="invoice",
        number="INV-0002",
        title="Moved",
        amount=Decimal("40.00"),
        project_id=other.id,
        status="draft",
    )
    db.add_all([invoice, quote, moved])
    db.flush()
    invoice_line = PracticeEntry(
        user_profile_id=profile.id,
        project_id=project.id,
        entry_type="invoice",
        title="Invoice INV-0001",
        amount=Decimal("100.00"),
        document_id=invoice.id,
        created_at=datetime.utcnow(),
    )
    quote_line = PracticeEntry(
        user_profile_id=profile.id,
        project_id=project.id,
        entry_type="quote",
        title="Quote QTE-0001",
        amount=Decimal("100.00"),
        document_id=quote.id,
        created_at=datetime.utcnow(),
    )
    payment = PracticeEntry(
        user_profile_id=profile.id,
        project_id=project.id,
        entry_type="payment",
        title="Payment · INV-0001",
        amount=Decimal("100.00"),
        document_id=invoice.id,
        document_ids=[invoice.id],
        created_at=datetime.utcnow(),
    )
    note = PracticeEntry(
        user_profile_id=profile.id,
        project_id=project.id,
        entry_type="note",
        title="Site note",
        created_at=datetime.utcnow(),
    )
    stale = PracticeEntry(
        user_profile_id=profile.id,
        project_id=project.id,
        entry_type="invoice",
        title="Invoice INV-0002",
        amount=Decimal("40.00"),
        document_id=moved.id,
        created_at=datetime.utcnow(),
    )
    db.add_all([invoice_line, quote_line, payment, note, stale])
    db.commit()
    return db, profile, project, other, invoice, quote, moved, invoice_line, quote_line, payment, note, stale


def test_delink_clears_the_file_and_leaves_the_document_and_receipt():
    db, profile, project, _other, invoice, quote, _moved, invoice_line, quote_line, payment, note, _stale = (
        _session()
    )
    delink_entry(project.id, invoice_line.id, db, profile.id)

    saved = db.get(PracticeDocument, invoice.id)
    assert saved is not None
    assert saved.project_id is None
    assert saved.status == "paid"
    assert saved.number == "INV-0001"
    assert (
        db.query(PracticeEntry)
        .filter(PracticeEntry.id == invoice_line.id)
        .count()
        == 0
    )
    receipt = db.get(PracticeEntry, payment.id)
    assert receipt is not None
    assert receipt.document_id == invoice.id
    assert receipt.document_ids == [invoice.id]
    still = db.get(PracticeDocument, quote.id)
    assert still is not None and still.project_id == project.id
    assert db.get(PracticeEntry, quote_line.id) is not None
    assert db.get(PracticeEntry, note.id) is not None


def test_delink_refuses_a_note_and_does_not_steal_a_document_from_another_file():
    db, profile, project, other, _invoice, _quote, moved, _invoice_line, _quote_line, _payment, note, stale = (
        _session()
    )
    with pytest.raises(HTTPException) as raised:
        delink_entry(project.id, note.id, db, profile.id)
    assert raised.value.status_code == 400
    assert db.get(PracticeEntry, note.id) is not None

    delink_entry(project.id, stale.id, db, profile.id)
    kept = db.get(PracticeDocument, moved.id)
    assert kept is not None and kept.project_id == other.id
    assert db.get(PracticeEntry, stale.id) is None


def test_a_receipt_can_keep_a_delinked_invoice_but_a_new_one_cannot_pick_it():
    db, profile, project, _other, invoice, _quote, _moved, invoice_line, _quote_line, payment, _note, _stale = (
        _session()
    )
    delink_entry(project.id, invoice_line.id, db, profile.id)
    updated = update_entry(
        project.id,
        payment.id,
        EntryUpdate(title="Payment · INV-0001", amount=Decimal("100.00"), document_ids=[invoice.id]),
        db,
        profile.id,
    )
    assert updated.document_id == invoice.id
    assert updated.document_ids == [invoice.id]

    with pytest.raises(HTTPException) as raised:
        add_entry(
            project.id,
            EntryCreate(
                entry_type="payment",
                title="Another",
                amount=Decimal("10.00"),
                document_ids=[invoice.id],
            ),
            db,
            profile.id,
        )
    assert raised.value.status_code == 404
