"""A client prefix numbers only new invoices. Issued invoices keep their numbers."""

from datetime import datetime
from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import UserProfile
from app.modules.practice.api import update_party
from app.modules.practice.commerce import create_document, duplicate_invoice
from app.modules.practice.models import (
    PracticeDocument,
    PracticeDocumentLine,
    PracticeEntry,
    PracticeLedger,
    PracticeParty,
    PracticeProject,
    PracticeSettings,
    PracticeTemplate,
)
from app.modules.practice.schemas import DocumentCreate, PartyUpdate


def _books():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(
        bind=engine,
        tables=[
            UserProfile.__table__,
            PracticeSettings.__table__,
            PracticeTemplate.__table__,
            PracticeParty.__table__,
            PracticeProject.__table__,
            PracticeLedger.__table__,
            PracticeDocument.__table__,
            PracticeDocumentLine.__table__,
            PracticeEntry.__table__,
        ],
    )
    db = sessionmaker(bind=engine)()
    profile = UserProfile(name="Workshop")
    db.add(profile)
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
            number_width=3,
            number_next=5,
            updated_at=datetime.utcnow(),
        )
    )
    ledger = PracticeLedger(
        user_profile_id=profile.id,
        name="Sales",
        type="income",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    project = PracticeProject(
        user_profile_id=profile.id,
        name="Kitchen",
        status="open",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    client = PracticeParty(
        user_profile_id=profile.id,
        kind="client",
        name="Site Client",
        invoice_prefix_override=True,
        invoice_prefix="SITE",
    )
    plain = PracticeParty(
        user_profile_id=profile.id,
        kind="client",
        name="Plain Client",
    )
    supplier = PracticeParty(
        user_profile_id=profile.id,
        kind="supplier",
        name="Timber Co",
    )
    db.add_all([ledger, project, client, plain, supplier])
    db.flush()
    issued = PracticeDocument(
        user_profile_id=profile.id,
        kind="invoice",
        number="INV-004",
        title="Already issued",
        amount=Decimal("100.00"),
        party_id=client.id,
        project_id=project.id,
        income_ledger_id=ledger.id,
        status="sent",
    )
    db.add(issued)
    db.commit()
    return db, profile, client, plain, supplier, issued, ledger


def _invoice_next(db):
    return (
        db.query(PracticeTemplate)
        .filter(PracticeTemplate.kind == "invoice")
        .one()
        .number_next
    )


def test_new_invoices_use_the_client_prefix_and_old_ones_stay():
    db, profile, client, plain, _supplier, issued, ledger = _books()
    body = DocumentCreate(
        kind="invoice",
        title="First custom",
        party_id=client.id,
        income_ledger_id=ledger.id,
        lines=[],
    )
    first = create_document(body, db, profile)
    second = create_document(
        DocumentCreate(
            kind="invoice",
            title="Second custom",
            party_id=client.id,
            income_ledger_id=ledger.id,
        ),
        db,
        profile,
    )
    assert first.number == "SITE-1"
    assert second.number == "SITE-2"
    assert _invoice_next(db) == 5
    db.refresh(issued)
    assert issued.number == "INV-004"

    copy = duplicate_invoice(issued.id, db, profile.id)
    assert copy.number == "SITE-3"
    db.refresh(issued)
    assert issued.number == "INV-004"

    update_party(
        client.id,
        PartyUpdate(invoice_prefix_override=True, invoice_prefix="YARD"),
        db,
        profile.id,
    )
    yard = create_document(
        DocumentCreate(
            kind="invoice",
            title="After the label change",
            party_id=client.id,
            income_ledger_id=ledger.id,
        ),
        db,
        profile,
    )
    assert yard.number == "YARD-1"
    assert {row.number for row in db.query(PracticeDocument).filter(PracticeDocument.number.like("SITE-%"))} == {
        "SITE-1",
        "SITE-2",
        "SITE-3",
    }

    plain_invoice = create_document(
        DocumentCreate(
            kind="invoice",
            title="Workspace number",
            party_id=plain.id,
            income_ledger_id=ledger.id,
        ),
        db,
        profile,
    )
    assert plain_invoice.number == "INV-005"
    assert _invoice_next(db) == 6

    quote = create_document(
        DocumentCreate(kind="quote", title="Still a quote", party_id=client.id),
        db,
        profile,
    )
    assert quote.number.startswith("QTE-")

    update_party(client.id, PartyUpdate(invoice_prefix_override=False), db, profile.id)
    reverted = create_document(
        DocumentCreate(
            kind="invoice",
            title="Back to the workspace sequence",
            party_id=client.id,
            income_ledger_id=ledger.id,
        ),
        db,
        profile,
    )
    assert reverted.number == "INV-006"


def test_prefix_must_be_letters_and_not_the_workspace_sequence():
    db, profile, client, _plain, supplier, _issued, _ledger = _books()
    with pytest.raises(HTTPException) as same:
        update_party(
            client.id,
            PartyUpdate(invoice_prefix_override=True, invoice_prefix="INV"),
            db,
            profile.id,
        )
    assert same.value.status_code == 400

    with pytest.raises(HTTPException) as marks:
        update_party(
            client.id,
            PartyUpdate(invoice_prefix_override=True, invoice_prefix="SITE-A"),
            db,
            profile.id,
        )
    assert marks.value.status_code == 400

    saved = update_party(
        client.id,
        PartyUpdate(invoice_prefix_override=True, invoice_prefix="site a"),
        db,
        profile.id,
    )
    assert saved.invoice_prefix == "SITEA"

    with pytest.raises(HTTPException) as supplier_prefix:
        update_party(
            supplier.id,
            PartyUpdate(invoice_prefix_override=True, invoice_prefix="TIMBER"),
            db,
            profile.id,
        )
    assert supplier_prefix.value.status_code == 400
