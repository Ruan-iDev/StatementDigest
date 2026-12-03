"""Part payments leave an invoice open until the linked receipts cover it."""

from datetime import date, datetime
from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import UserProfile
from app.modules.practice.api import add_entry, update_entry
from app.modules.practice.commerce import (
    allocate_invoice_credits,
    filter_payment_invoice_ids,
    invoice_is_settled,
    receipt_slices_for_invoice,
)
from app.modules.practice.models import (
    PracticeDocument,
    PracticeEntry,
    PracticeProject,
    PracticeSettings,
)
from app.modules.practice.schemas import EntryCreate, EntryUpdate


def test_part_payment_does_not_settle_the_invoice():
    credits = allocate_invoice_credits(
        {1: Decimal("9419.68")},
        [(Decimal("1883.94"), [1])],
    )
    assert credits[1] == Decimal("1883.94")
    assert not invoice_is_settled(Decimal("9419.68"), credits[1])


def test_second_part_payment_settles_the_invoice():
    credits = allocate_invoice_credits(
        {1: Decimal("9419.68")},
        [(Decimal("1883.94"), [1]), (Decimal("7535.74"), [1])],
    )
    assert credits[1] == Decimal("9419.68")
    assert invoice_is_settled(Decimal("9419.68"), credits[1])


def test_one_receipt_fills_invoices_in_list_order():
    credits = allocate_invoice_credits(
        {36: Decimal("9205.71"), 35: Decimal("3626.27")},
        [(Decimal("12831.98"), [36, 35])],
    )
    assert credits[36] == Decimal("9205.71")
    assert credits[35] == Decimal("3626.27")
    assert invoice_is_settled(Decimal("9205.71"), credits[36])
    assert invoice_is_settled(Decimal("3626.27"), credits[35])


def test_first_ticked_invoice_is_settled_before_the_second_gets_the_rest():
    """Tick order, not invoice number. The first invoice takes what it is owed.

    A later invoice that is only ticked second stays open for the leftover.
    R44,687.20 still open, then a R40,462.19 invoice, against R58,124.17,
    leaves R13,436.97 on the second invoice and R27,025.22 still due.
    """
    first = Decimal("44687.20")
    second = Decimal("40462.19")
    credits = allocate_invoice_credits(
        {37: first, 47: second},
        [(Decimal("58124.17"), [37, 47])],
    )
    assert credits[37] == first
    assert credits[47] == Decimal("13436.97")
    assert invoice_is_settled(first, credits[37])
    assert not invoice_is_settled(second, credits[47])
    assert second - credits[47] == Decimal("27025.22")


def test_ticking_the_newer_invoice_first_pays_that_one_in_full():
    credits = allocate_invoice_credits(
        {37: Decimal("44687.20"), 47: Decimal("40462.19")},
        [(Decimal("58124.17"), [47, 37])],
    )
    assert credits[47] == Decimal("40462.19")
    assert invoice_is_settled(Decimal("40462.19"), credits[47])
    assert credits[37] == Decimal("17661.98")
    assert not invoice_is_settled(Decimal("44687.20"), credits[37])


def test_short_receipt_leaves_the_later_invoice_untouched():
    credits = allocate_invoice_credits(
        {1: Decimal("100.00"), 2: Decimal("80.00")},
        [(Decimal("40.00"), [1, 2])],
    )
    assert credits[1] == Decimal("40.00")
    assert credits[2] == Decimal("0.00")
    assert not invoice_is_settled(Decimal("100.00"), credits[1])


def test_overpay_on_one_invoice_does_not_spill_onto_another():
    credits = allocate_invoice_credits(
        {1: Decimal("100.00"), 2: Decimal("50.00")},
        [(Decimal("130.00"), [1])],
    )
    assert credits[1] == Decimal("130.00")
    assert credits[2] == Decimal("0.00")
    assert invoice_is_settled(Decimal("100.00"), credits[1])


def test_receipt_slices_keep_each_part_payment():
    slices = receipt_slices_for_invoice(
        {1: Decimal("9419.68")},
        [
            (date(2026, 3, 2), Decimal("1883.94"), [1]),
            (date(2026, 3, 18), Decimal("7535.74"), [1]),
        ],
        1,
    )
    assert slices == [
        (date(2026, 3, 2), Decimal("1883.94")),
        (date(2026, 3, 18), Decimal("7535.74")),
    ]


def test_shared_receipt_slice_is_only_this_invoice():
    slices = receipt_slices_for_invoice(
        {36: Decimal("9205.71"), 35: Decimal("3626.27")},
        [(date(2026, 4, 1), Decimal("12831.98"), [36, 35])],
        35,
    )
    assert slices == [(date(2026, 4, 1), Decimal("3626.27"))]
    earlier = receipt_slices_for_invoice(
        {1: Decimal("100.00"), 2: Decimal("80.00")},
        [(date(2026, 4, 1), Decimal("40.00"), [1, 2])],
        2,
    )
    assert earlier == []


def test_overpay_slice_is_the_whole_receipt():
    slices = receipt_slices_for_invoice(
        {1: Decimal("100.00")},
        [(date(2026, 5, 1), Decimal("130.00"), [1])],
        1,
    )
    assert slices == [(date(2026, 5, 1), Decimal("130.00"))]


def test_zero_receipt_does_not_settle():
    assert not invoice_is_settled(Decimal("0.00"), Decimal("0.00"))
    assert not invoice_is_settled(Decimal("10.00"), Decimal("0.00"))


def test_new_receipt_can_only_name_invoices_on_the_file():
    assert filter_payment_invoice_ids([2, 2], on_project={2}, already_linked=set()) == [2]
    with pytest.raises(HTTPException):
        filter_payment_invoice_ids([9], on_project={2}, already_linked=set())


def test_new_receipt_can_name_an_unassigned_invoice_for_this_client():
    assert filter_payment_invoice_ids(
        [9], on_project=set(), already_linked=set(), claimable={9}
    ) == [9]
    with pytest.raises(HTTPException):
        filter_payment_invoice_ids([9], on_project=set(), already_linked=set(), claimable=set())


def test_editing_a_receipt_keeps_an_invoice_delinked_from_the_file():
    assert filter_payment_invoice_ids([9, 2], on_project={2}, already_linked={9}) == [9, 2]


def _books():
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
    db = sessionmaker(bind=engine, autoflush=False)()
    profile = UserProfile(name="Test")
    db.add(profile)
    db.flush()
    project = PracticeProject(
        user_profile_id=profile.id,
        client_id=7,
        name="Gazebo Bar",
        status="open",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    other = PracticeProject(
        user_profile_id=profile.id,
        client_id=7,
        name="Other job",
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
        number="INV-0040",
        title="Partial Deposit A",
        amount=Decimal("250.00"),
        party_id=7,
        project_id=None,
        status="draft",
    )
    stranger = PracticeDocument(
        user_profile_id=profile.id,
        kind="invoice",
        number="INV-0099",
        title="Someone else",
        amount=Decimal("10.00"),
        party_id=8,
        project_id=None,
        status="draft",
    )
    parked = PracticeDocument(
        user_profile_id=profile.id,
        kind="invoice",
        number="INV-0012",
        title="Already filed",
        amount=Decimal("40.00"),
        party_id=7,
        project_id=other.id,
        status="draft",
    )
    db.add_all([invoice, stranger, parked])
    db.flush()
    payment = PracticeEntry(
        user_profile_id=profile.id,
        project_id=project.id,
        entry_type="payment",
        title="Payment received",
        amount=Decimal("250.00"),
        document_id=None,
        document_ids=None,
        created_at=datetime.utcnow(),
    )
    db.add(payment)
    db.commit()
    return db, profile, project, invoice, stranger, parked, payment


def test_editing_a_receipt_credits_the_clients_unassigned_invoice():
    db, profile, project, invoice, _stranger, _parked, payment = _books()
    updated = update_entry(
        project.id,
        payment.id,
        EntryUpdate(document_ids=[invoice.id]),
        db,
        profile.id,
    )
    assert updated.document_ids == [invoice.id]
    saved = db.get(PracticeDocument, invoice.id)
    assert saved is not None
    assert saved.project_id == project.id
    assert saved.status == "paid"
    trail = (
        db.query(PracticeEntry)
        .filter(
            PracticeEntry.project_id == project.id,
            PracticeEntry.entry_type == "invoice",
            PracticeEntry.document_id == invoice.id,
        )
        .all()
    )
    assert len(trail) == 1
    again = update_entry(
        project.id,
        payment.id,
        EntryUpdate(document_ids=[invoice.id]),
        db,
        profile.id,
    )
    assert again.document_ids == [invoice.id]
    assert (
        db.query(PracticeEntry)
        .filter(
            PracticeEntry.project_id == project.id,
            PracticeEntry.entry_type == "invoice",
            PracticeEntry.document_id == invoice.id,
        )
        .count()
        == 1
    )


def test_a_receipt_cannot_take_another_clients_invoice_or_one_on_another_file():
    db, profile, project, _invoice, stranger, parked, _payment = _books()
    with pytest.raises(HTTPException) as other_client:
        add_entry(
            project.id,
            EntryCreate(
                entry_type="payment",
                title="Payment",
                amount=Decimal("10.00"),
                document_ids=[stranger.id],
            ),
            db,
            profile.id,
        )
    assert other_client.value.status_code == 404
    with pytest.raises(HTTPException) as other_file:
        add_entry(
            project.id,
            EntryCreate(
                entry_type="payment",
                title="Payment",
                amount=Decimal("40.00"),
                document_ids=[parked.id],
            ),
            db,
            profile.id,
        )
    assert other_file.value.status_code == 404
    assert db.get(PracticeDocument, stranger.id).project_id is None
    assert db.get(PracticeDocument, parked.id).project_id != project.id
