"""A split refund books one charge as a company expense and a staff refund."""

from datetime import date, datetime
from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import UserProfile
from app.modules.practice.commerce import create_split_expense
from app.modules.practice.models import (
    PracticeEntry,
    PracticeExpense,
    PracticeLedger,
    PracticeProject,
    PracticeSettings,
    PracticeStaff,
)
from app.modules.practice.schemas import ExpenseSplitCreate


def _db():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(
        bind=engine,
        tables=[
            UserProfile.__table__,
            PracticeSettings.__table__,
            PracticeLedger.__table__,
            PracticeProject.__table__,
            PracticeStaff.__table__,
            PracticeExpense.__table__,
            PracticeEntry.__table__,
        ],
    )
    db = sessionmaker(bind=engine)()
    profile = UserProfile(name="Workshop")
    db.add(profile)
    db.flush()
    project = PracticeProject(
        user_profile_id=profile.id,
        name="Shopfront",
        status="open",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    company = PracticeLedger(
        user_profile_id=profile.id,
        name="Consumables",
        type="expense",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    staff_ledger = PracticeLedger(
        user_profile_id=profile.id,
        name="Staff refunds",
        type="expense",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    staff = PracticeStaff(
        user_profile_id=profile.id,
        name="Thabo",
        wage_period="day",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add_all([project, company, staff_ledger, staff])
    db.commit()
    return db, profile, project, company, staff_ledger, staff


def test_split_refund_posts_company_and_staff_ledgers():
    db, profile, project, company, staff_ledger, staff = _db()
    saved = create_split_expense(
        ExpenseSplitCreate(
            project_id=project.id,
            description="Paint",
            incurred_on=date(2026, 6, 2),
            company_amount=Decimal("180.00"),
            company_ledger_id=company.id,
            staff_amount=Decimal("70.00"),
            staff_ledger_id=staff_ledger.id,
            staff_id=staff.id,
        ),
        db,
        profile.id,
    )
    assert len(saved) == 2
    company_line, staff_line = saved
    assert company_line.description == "Paint · Company"
    assert company_line.amount == Decimal("180.00")
    assert company_line.ledger_id == company.id
    assert company_line.is_refund is False
    assert company_line.staff_id is None
    assert staff_line.description == "Paint · Staff"
    assert staff_line.amount == Decimal("70.00")
    assert staff_line.ledger_id == staff_ledger.id
    assert staff_line.is_refund is True
    assert staff_line.staff_id == staff.id

    trails = (
        db.query(PracticeEntry)
        .filter(PracticeEntry.project_id == project.id, PracticeEntry.entry_type == "expense")
        .order_by(PracticeEntry.id.asc())
        .all()
    )
    assert len(trails) == 1
    assert trails[0].title == "Paint"
    assert trails[0].amount == Decimal("250.00")
    assert trails[0].expense_id == company_line.id
    assert trails[0].paired_expense_id == staff_line.id


def test_split_refund_rejects_a_zero_share():
    db, profile, project, company, staff_ledger, staff = _db()
    with pytest.raises(HTTPException) as caught:
        create_split_expense(
            ExpenseSplitCreate(
                project_id=project.id,
                description="Paint",
                company_amount=Decimal("0"),
                company_ledger_id=company.id,
                staff_amount=Decimal("70"),
                staff_ledger_id=staff_ledger.id,
                staff_id=staff.id,
            ),
            db,
            profile.id,
        )
    assert caught.value.status_code == 400
    assert db.query(PracticeExpense).count() == 0
