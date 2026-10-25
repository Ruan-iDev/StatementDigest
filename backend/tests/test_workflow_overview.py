"""Dashboard overview plots received payments by month, and ignores other trail lines."""

from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import UserProfile
from app.modules.practice.models import (
    PracticeDocument,
    PracticeEntry,
    PracticeExpense,
    PracticeProject,
    PracticeWage,
)
from app.modules.practice.overview import build_workflow_overview


def _db():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(
        bind=engine,
        tables=[
            UserProfile.__table__,
            PracticeProject.__table__,
            PracticeDocument.__table__,
            PracticeExpense.__table__,
            PracticeWage.__table__,
            PracticeEntry.__table__,
        ],
    )
    db = sessionmaker(bind=engine)()
    profile = UserProfile(name="Workshop", fy_start_month=3, currency="ZAR")
    db.add(profile)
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
    db.add_all(
        [
            PracticeEntry(
                user_profile_id=profile.id,
                project_id=project.id,
                entry_type="payment",
                title="Deposit",
                amount=Decimal("1000.00"),
                occurred_on=date(2026, 4, 2),
                created_at=datetime.utcnow(),
            ),
            PracticeEntry(
                user_profile_id=profile.id,
                project_id=project.id,
                entry_type="payment",
                title="Balance",
                amount=Decimal("500.00"),
                occurred_on=date(2026, 4, 20),
                created_at=datetime.utcnow(),
            ),
            PracticeEntry(
                user_profile_id=profile.id,
                project_id=project.id,
                entry_type="note",
                title="Site note",
                amount=Decimal("999.00"),
                occurred_on=date(2026, 4, 20),
                created_at=datetime.utcnow(),
            ),
            PracticeEntry(
                user_profile_id=profile.id,
                project_id=project.id,
                entry_type="payment",
                title="Last year",
                amount=Decimal("80.00"),
                occurred_on=date(2026, 1, 15),
                created_at=datetime.utcnow(),
            ),
        ]
    )
    db.commit()
    return db, profile


def test_payments_sum_into_the_month_and_skip_other_entries():
    db, profile = _db()
    overview = build_workflow_overview(db, profile, fy_start_year=2026)
    april = next(m for m in overview.months if m.month == "2026-04")
    assert april.payments == Decimal("1500.00")
    assert april.invoices == Decimal("0.00")
    assert overview.totals.payments == Decimal("1500.00")
    assert all(m.payments == Decimal("0.00") for m in overview.months if m.month != "2026-04")
