"""By supplier uses the financial-year months and only captured expenses."""

from datetime import date
from decimal import Decimal

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import UserProfile
from app.modules.practice.models import (
    PracticeDocument,
    PracticeEntry,
    PracticeExpense,
    PracticeLedger,
    PracticeParty,
    PracticeProject,
    PracticeStaff,
    PracticeTravel,
    PracticeWage,
)
from app.modules.practice.overview import build_workflow_report, workflow_supplier_detail


def test_supplier_spend_follows_the_financial_year_months():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(
        bind=engine,
        tables=[
            UserProfile.__table__,
            PracticeParty.__table__,
            PracticeLedger.__table__,
            PracticeProject.__table__,
            PracticeDocument.__table__,
            PracticeExpense.__table__,
            PracticeEntry.__table__,
            PracticeStaff.__table__,
            PracticeWage.__table__,
            PracticeTravel.__table__,
        ],
    )
    db = sessionmaker(bind=engine, autoflush=False)()
    profile = UserProfile(name="Books", fy_start_month=3, currency="ZAR")
    db.add(profile)
    db.flush()
    timber = PracticeParty(user_profile_id=profile.id, kind="supplier", name="Timber Co")
    db.add(timber)
    db.flush()
    fuel = PracticeLedger(user_profile_id=profile.id, name="Fuel", type="expense")
    db.add(fuel)
    db.flush()
    project = PracticeProject(user_profile_id=profile.id, name="Gazebo Bar", status="open")
    db.add(project)
    db.flush()
    staff = PracticeStaff(user_profile_id=profile.id, name="Ada")
    db.add(staff)
    db.flush()
    db.add_all(
        [
            PracticeExpense(
                user_profile_id=profile.id,
                project_id=project.id,
                ledger_id=fuel.id,
                supplier_id=timber.id,
                description="Boards",
                vendor_name="Old Timber",
                amount=Decimal("80.00"),
                incurred_on=date(2026, 9, 3),
            ),
            PracticeExpense(
                user_profile_id=profile.id,
                project_id=project.id,
                ledger_id=fuel.id,
                supplier_id=timber.id,
                description="More boards",
                vendor_name="Old Timber",
                amount=Decimal("20.00"),
                incurred_on=date(2026, 9, 18),
            ),
            PracticeExpense(
                user_profile_id=profile.id,
                project_id=project.id,
                ledger_id=fuel.id,
                supplier_id=timber.id,
                description="October",
                amount=Decimal("10.00"),
                incurred_on=date(2026, 10, 2),
            ),
            PracticeExpense(
                user_profile_id=profile.id,
                project_id=project.id,
                ledger_id=fuel.id,
                description="Diesel",
                vendor_name="Pump",
                amount=Decimal("25.00"),
                incurred_on=date(2026, 9, 4),
            ),
            PracticeExpense(
                user_profile_id=profile.id,
                project_id=project.id,
                ledger_id=fuel.id,
                description="Diesel again",
                vendor_name="pump",
                amount=Decimal("15.00"),
                incurred_on=date(2026, 9, 9),
            ),
            PracticeExpense(
                user_profile_id=profile.id,
                project_id=project.id,
                ledger_id=fuel.id,
                description="Cash slip",
                amount=Decimal("5.00"),
                incurred_on=date(2026, 3, 2),
            ),
            PracticeExpense(
                user_profile_id=profile.id,
                project_id=project.id,
                ledger_id=fuel.id,
                supplier_id=timber.id,
                description="Last year",
                amount=Decimal("500.00"),
                incurred_on=date(2026, 2, 1),
            ),
            PracticeExpense(
                user_profile_id=profile.id,
                project_id=project.id,
                ledger_id=fuel.id,
                description="Archived",
                vendor_name="Pump",
                amount=Decimal("9.00"),
                incurred_on=date(2026, 9, 5),
                is_archived=True,
            ),
            PracticeEntry(
                user_profile_id=profile.id,
                project_id=project.id,
                entry_type="payment",
                title="Fuel refund",
                amount=Decimal("30.00"),
                occurred_on=date(2026, 9, 18),
                ledger_id=fuel.id,
            ),
            PracticeWage(
                user_profile_id=profile.id,
                project_id=project.id,
                staff_id=staff.id,
                ledger_id=fuel.id,
                amount=Decimal("40.00"),
                occurred_on=date(2026, 9, 9),
            ),
            PracticeTravel(
                user_profile_id=profile.id,
                project_id=project.id,
                staff_id=staff.id,
                ledger_id=fuel.id,
                km=Decimal("10.00"),
                price_per_litre=Decimal("1.5000"),
                amount=Decimal("15.00"),
                occurred_on=date(2026, 9, 11),
            ),
        ]
    )
    db.commit()

    report = build_workflow_report(db, profile, fy_start_year=2026)
    spend = report.supplier_spend
    assert [col.month_name for col in spend.months] == [
        "Mar",
        "Apr",
        "May",
        "Jun",
        "Jul",
        "Aug",
        "Sep",
        "Oct",
        "Nov",
        "Dec",
        "Jan",
        "Feb",
    ]
    by_name = {row.supplier_name: row for row in spend.rows}
    assert list(by_name) == ["Old Timber", "Pump", "Timber Co", "No vendor"]
    assert by_name["Old Timber"].supplier_id == timber.id
    assert by_name["Old Timber"].amounts[6] == Decimal("100.00")
    assert by_name["Old Timber"].total == Decimal("100.00")
    assert by_name["Timber Co"].amounts[7] == Decimal("10.00")
    assert by_name["Timber Co"].total == Decimal("10.00")
    assert by_name["Pump"].supplier_id is None
    assert by_name["Pump"].amounts[6] == Decimal("40.00")
    assert by_name["Pump"].total == Decimal("40.00")
    assert by_name["No vendor"].blank is True
    assert by_name["Old Timber"].blank is False
    assert by_name["No vendor"].amounts[0] == Decimal("5.00")
    assert spend.month_totals[0] == Decimal("5.00")
    assert spend.month_totals[6] == Decimal("140.00")
    assert spend.month_totals[7] == Decimal("10.00")
    assert spend.total == Decimal("155.00")
    assert sum(spend.month_totals, Decimal("0")) == spend.total
    fuel_row = next(row for row in report.month_pl.expense_rows if row.ledger_name == "Fuel")
    assert fuel_row.amounts[6] != spend.month_totals[6]

    timber = workflow_supplier_detail(
        db, profile, fy_start_year=2026, vendor="old timber", blank=False, all_vendors=False, month="2026-09"
    )
    assert timber.amount == Decimal("100.00")
    assert [line.title for line in timber.lines] == ["Boards · Fuel", "More boards · Fuel"]
    year_timber = workflow_supplier_detail(
        db, profile, fy_start_year=2026, vendor="Old Timber", blank=False, all_vendors=False, month="total"
    )
    assert year_timber.amount == by_name["Old Timber"].total
    blank = workflow_supplier_detail(
        db, profile, fy_start_year=2026, vendor="", blank=True, all_vendors=False, month="2026-03"
    )
    assert blank.ledger_name == "No vendor"
    assert blank.amount == Decimal("5.00")
    september = workflow_supplier_detail(
        db, profile, fy_start_year=2026, vendor="", blank=False, all_vendors=True, month="2026-09"
    )
    assert september.amount == spend.month_totals[6]
    assert {line.kind for line in september.lines} == {"expense"}
    assert workflow_supplier_detail(
        db, profile, fy_start_year=2026, vendor="", blank=False, all_vendors=True, month="total"
    ).amount == spend.total
