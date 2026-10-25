"""Staff loans stay off wages and show on the staff statement."""

from datetime import date, datetime
from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import UserProfile
from app.modules.practice.models import (
    PracticeExpense,
    PracticeLedger,
    PracticeProject,
    PracticeStaff,
    PracticeStaffLoan,
    PracticeStaffWageHistory,
    PracticeTravel,
    PracticeWage,
)
from app.modules.practice.schemas import StaffLoanCreate
from app.modules.practice.staff import create_staff_loan, delete_staff_loan, staff_statement


def _db():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(
        bind=engine,
        tables=[
            UserProfile.__table__,
            PracticeLedger.__table__,
            PracticeProject.__table__,
            PracticeStaff.__table__,
            PracticeStaffLoan.__table__,
            PracticeStaffWageHistory.__table__,
            PracticeWage.__table__,
            PracticeExpense.__table__,
            PracticeTravel.__table__,
        ],
    )
    db = sessionmaker(bind=engine)()
    profile = UserProfile(name="Workshop")
    db.add(profile)
    db.flush()
    staff = PracticeStaff(
        user_profile_id=profile.id,
        name="Thabo",
        wage_period="day",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add(staff)
    db.flush()
    project = PracticeProject(
        user_profile_id=profile.id,
        name="Shopfront",
        status="open",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add(project)
    db.flush()
    wage = PracticeWage(
        user_profile_id=profile.id,
        project_id=project.id,
        staff_id=staff.id,
        amount=Decimal("1050.00"),
        occurred_on=date(2026, 3, 12),
        created_at=datetime.utcnow(),
    )
    db.add(wage)
    db.commit()
    return db, profile, staff


def test_loan_lands_on_the_statement_and_leaves_wages_alone():
    db, profile, staff = _db()
    saved = create_staff_loan(
        staff.id,
        StaffLoanCreate(amount=Decimal("2000"), occurred_on=date(2026, 4, 4), notes="  Tools  "),
        db,
        profile.id,
    )
    assert saved.amount == Decimal("2000.00")
    assert saved.notes == "Tools"
    assert saved.occurred_on == date(2026, 4, 4)

    statement = staff_statement(staff.id, db, profile.id)
    assert statement.totals.spent == Decimal("1050.00")
    assert statement.totals.count == 1
    assert len(statement.wages) == 1
    assert len(statement.loans) == 1
    assert statement.loans[0].amount == Decimal("2000.00")
    assert statement.loans[0].notes == "Tools"


def test_loan_amount_must_be_greater_than_zero():
    db, profile, staff = _db()
    with pytest.raises(HTTPException) as caught:
        create_staff_loan(
            staff.id,
            StaffLoanCreate(amount=Decimal("0"), occurred_on=date(2026, 4, 4)),
            db,
            profile.id,
        )
    assert caught.value.status_code == 400
    assert staff_statement(staff.id, db, profile.id).loans == []


def test_removing_a_loan_drops_it_from_the_statement():
    db, profile, staff = _db()
    saved = create_staff_loan(
        staff.id,
        StaffLoanCreate(amount=Decimal("500.50"), occurred_on=date(2026, 5, 1)),
        db,
        profile.id,
    )
    delete_staff_loan(staff.id, saved.id, db, profile.id)
    assert staff_statement(staff.id, db, profile.id).loans == []
    with pytest.raises(HTTPException) as caught:
        delete_staff_loan(staff.id, saved.id, db, profile.id)
    assert caught.value.status_code == 404
