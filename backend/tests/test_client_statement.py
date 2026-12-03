"""A client account statement lists that client's invoices and the receipt slices on them."""

from datetime import date, datetime
from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import UserProfile
from app.modules.practice.commerce import client_account_statement
from app.modules.practice.models import (
    PracticeDocument,
    PracticeEntry,
    PracticeParty,
    PracticeProject,
    PracticeSettings,
)


def _db():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(
        bind=engine,
        tables=[
            UserProfile.__table__,
            PracticeSettings.__table__,
            PracticeParty.__table__,
            PracticeProject.__table__,
            PracticeDocument.__table__,
            PracticeEntry.__table__,
        ],
    )
    db = sessionmaker(bind=engine, autoflush=False)()
    profile = UserProfile(name="Test")
    db.add(profile)
    db.flush()
    db.add(
        PracticeSettings(
            user_profile_id=profile.id,
            quotes_enabled=True,
            invoices_enabled=True,
            projects_enabled=True,
            work_flow_enabled=True,
            updated_at=datetime.utcnow(),
        )
    )
    return db, profile


def _party(db, profile_id, name, kind="client"):
    row = PracticeParty(
        user_profile_id=profile_id,
        kind=kind,
        party_type="business",
        name=name,
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add(row)
    db.flush()
    return row


def _project(db, profile_id, client_id, name):
    row = PracticeProject(
        user_profile_id=profile_id,
        client_id=client_id,
        name=name,
        status="open",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add(row)
    db.flush()
    return row


def _invoice(db, profile_id, party_id, project_id, number, amount, issued_on, status="draft", title="Work"):
    row = PracticeDocument(
        user_profile_id=profile_id,
        kind="invoice",
        number=number,
        title=title,
        amount=Decimal(amount),
        party_id=party_id,
        project_id=project_id,
        status=status,
        issued_on=issued_on,
    )
    db.add(row)
    db.flush()
    return row


def _payment(db, profile_id, project_id, amount, occurred_on, invoice_ids, title="Payment"):
    row = PracticeEntry(
        user_profile_id=profile_id,
        project_id=project_id,
        entry_type="payment",
        title=title,
        body="EFT",
        amount=Decimal(amount),
        document_id=invoice_ids[0] if invoice_ids else None,
        document_ids=list(invoice_ids),
        occurred_on=occurred_on,
        created_at=datetime.utcnow(),
    )
    db.add(row)
    db.flush()
    return row


def test_statement_runs_from_the_first_invoice_and_splits_each_receipt():
    db, profile = _db()
    client = _party(db, profile.id, "Isa Carstens")
    other = _party(db, profile.id, "Someone else")
    kitchen = _project(db, profile.id, client.id, "Kitchen")
    side = _project(db, profile.id, other.id, "Other job")
    later = _invoice(db, profile.id, client.id, kitchen.id, "INV-B", "400.00", date(2026, 2, 1), title="Phase 2")
    first = _invoice(db, profile.id, client.id, kitchen.id, "INV-A", "1000.00", date(2026, 1, 5), title="Deposit")
    voided = _invoice(
        db, profile.id, client.id, kitchen.id, "INV-C", "200.00", date(2026, 3, 1), status="void", title="Cancelled job"
    )
    marked = _invoice(
        db, profile.id, client.id, kitchen.id, "INV-D", "80.00", date(2026, 4, 1), status="paid", title="Cash job"
    )
    stranger = _invoice(db, profile.id, other.id, side.id, "INV-X", "500.00", date(2026, 1, 1))
    _payment(db, profile.id, kitchen.id, "600.00", date(2026, 1, 20), [first.id], title="Payment · INV-A")
    shared = _payment(db, profile.id, kitchen.id, "900.00", date(2026, 2, 10), [first.id, later.id])
    _payment(db, profile.id, kitchen.id, "50.00", date(2026, 3, 2), [voided.id])
    _payment(db, profile.id, side.id, "500.00", date(2026, 1, 8), [stranger.id])
    db.commit()

    out = client_account_statement(client.id, db, profile.id)

    assert [row.number for row in out.invoices] == ["INV-A", "INV-B", "INV-C", "INV-D"]
    assert out.opened_on == date(2026, 1, 5)
    assert out.closed_on == date(2026, 4, 1)
    assert out.invoices[0].project_name == "Kitchen"
    assert out.invoices[0].amount_paid == Decimal("1000.00")
    assert out.invoices[0].balance == Decimal("0.00")
    assert out.invoices[1].amount_paid == Decimal("400.00")
    assert out.invoices[1].balance == Decimal("0.00")
    assert out.invoices[2].cancelled is True
    assert out.invoices[2].amount_paid == Decimal("0.00")
    assert out.invoices[3].marked_paid is True
    assert out.invoices[3].amount_paid == Decimal("80.00")
    assert out.invoices[3].balance == Decimal("0.00")
    assert [pay.amount for pay in out.payments] == [
        Decimal("600.00"),
        Decimal("900.00"),
        Decimal("50.00"),
    ]
    assert [(row.invoice_number, row.amount) for row in out.payments[0].allocations] == [
        ("INV-A", Decimal("600.00"))
    ]
    assert [(row.invoice_number, row.amount) for row in out.payments[1].allocations] == [
        ("INV-A", Decimal("400.00")),
        ("INV-B", Decimal("400.00")),
    ]
    assert out.payments[1].id == shared.id
    assert out.payments[1].elsewhere == Decimal("100.00")
    assert out.payments[2].allocations == []
    assert out.payments[2].elsewhere == Decimal("50.00")
    assert out.totals.invoiced == Decimal("1480.00")
    assert out.totals.paid == Decimal("1480.00")
    assert out.totals.balance == Decimal("0.00")
    assert out.totals.invoice_count == 4
    assert out.totals.payment_count == 3


def test_part_payment_leaves_the_balance_on_the_statement():
    db, profile = _db()
    client = _party(db, profile.id, "Client")
    project = _project(db, profile.id, client.id, "Job")
    invoice = _invoice(db, profile.id, client.id, project.id, "INV-1", "250.00", date(2026, 5, 1))
    _payment(db, profile.id, project.id, "100.00", date(2026, 5, 4), [invoice.id])
    db.commit()

    out = client_account_statement(client.id, db, profile.id)

    assert out.invoices[0].amount_paid == Decimal("100.00")
    assert out.invoices[0].balance == Decimal("150.00")
    assert out.payments[0].allocations[0].amount == Decimal("100.00")
    assert out.payments[0].elsewhere == Decimal("0.00")
    assert out.totals.invoiced == Decimal("250.00")
    assert out.totals.paid == Decimal("100.00")
    assert out.totals.balance == Decimal("150.00")


def test_a_shared_receipt_keeps_the_other_clients_slice_off_this_statement():
    db, profile = _db()
    client = _party(db, profile.id, "Client")
    other = _party(db, profile.id, "Other")
    project = _project(db, profile.id, client.id, "Job")
    side = _project(db, profile.id, other.id, "Side")
    own = _invoice(db, profile.id, client.id, project.id, "INV-1", "100.00", date(2026, 6, 1))
    theirs = _invoice(db, profile.id, other.id, side.id, "INV-9", "40.00", date(2026, 6, 1))
    _payment(db, profile.id, project.id, "100.00", date(2026, 6, 2), [theirs.id, own.id])
    db.commit()

    out = client_account_statement(client.id, db, profile.id)

    assert [row.number for row in out.invoices] == ["INV-1"]
    assert [(row.invoice_number, row.amount) for row in out.payments[0].allocations] == [
        ("INV-1", Decimal("60.00"))
    ]
    assert out.payments[0].elsewhere == Decimal("40.00")
    assert out.invoices[0].amount_paid == Decimal("60.00")
    assert out.invoices[0].balance == Decimal("40.00")


def test_a_supplier_has_no_client_account_statement():
    db, profile = _db()
    supplier = _party(db, profile.id, "Board Mart", kind="supplier")
    db.commit()

    with pytest.raises(HTTPException) as exc:
        client_account_statement(supplier.id, db, profile.id)
    assert exc.value.status_code == 400
