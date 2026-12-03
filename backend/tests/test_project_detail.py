"""By project drill-down lists the captures that add up to the cell."""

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
from app.modules.practice.overview import build_workflow_report, workflow_project_detail


def test_project_detail_matches_the_calendar_year_cell():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(
        bind=engine,
        tables=[
            UserProfile.__table__,
            PracticeParty.__table__,
            PracticeLedger.__table__,
            PracticeProject.__table__,
            PracticeDocument.__table__,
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
    fuel = PracticeLedger(user_profile_id=profile.id, name="Fuel", type="expense")
    db.add_all([sales, fuel])
    db.flush()
    gazebo = PracticeProject(user_profile_id=profile.id, name="Gazebo Bar", status="open")
    yard = PracticeProject(user_profile_id=profile.id, name="Yard", status="open")
    db.add_all([gazebo, yard])
    db.flush()
    staff = PracticeStaff(user_profile_id=profile.id, name="Ada")
    db.add(staff)
    db.flush()
    invoice = PracticeDocument(
        user_profile_id=profile.id,
        kind="invoice",
        number="INV-A",
        title="September",
        amount=Decimal("1000.00"),
        issued_on=date(2026, 9, 15),
        project_id=gazebo.id,
        income_ledger_id=sales.id,
        status="draft",
    )
    db.add(invoice)
    db.flush()
    db.add_all(
        [
            PracticeDocument(
                user_profile_id=profile.id,
                kind="invoice",
                number="INV-Y",
                title="Yard",
                amount=Decimal("200.00"),
                issued_on=date(2026, 10, 1),
                project_id=yard.id,
                income_ledger_id=sales.id,
                status="draft",
            ),
            PracticeDocument(
                user_profile_id=profile.id,
                kind="invoice",
                number="INV-FREE",
                title="No project",
                amount=Decimal("30.00"),
                issued_on=date(2026, 3, 2),
                project_id=None,
                income_ledger_id=sales.id,
                status="draft",
            ),
            PracticeDocument(
                user_profile_id=profile.id,
                kind="invoice",
                number="INV-VOID",
                title="Void",
                amount=Decimal("50.00"),
                issued_on=date(2026, 9, 1),
                project_id=gazebo.id,
                income_ledger_id=sales.id,
                status="void",
            ),
            PracticeDocument(
                user_profile_id=profile.id,
                kind="quote",
                number="QTE-1",
                title="Quote",
                amount=Decimal("80.00"),
                issued_on=date(2026, 9, 2),
                project_id=gazebo.id,
                income_ledger_id=sales.id,
                status="draft",
            ),
            PracticeEntry(
                user_profile_id=profile.id,
                project_id=gazebo.id,
                entry_type="payment",
                title="Linked receipt",
                amount=Decimal("200.00"),
                occurred_on=date(2026, 9, 20),
                ledger_id=sales.id,
                document_id=invoice.id,
                document_ids=[invoice.id],
            ),
            PracticeEntry(
                user_profile_id=profile.id,
                project_id=gazebo.id,
                entry_type="payment",
                title="Loose receipt",
                amount=Decimal("50.00"),
                occurred_on=date(2026, 9, 21),
                ledger_id=sales.id,
            ),
            PracticeExpense(
                user_profile_id=profile.id,
                project_id=gazebo.id,
                ledger_id=fuel.id,
                description="Diesel",
                vendor_name="Pump",
                amount=Decimal("80.00"),
                incurred_on=date(2026, 9, 3),
            ),
            PracticeExpense(
                user_profile_id=profile.id,
                project_id=yard.id,
                ledger_id=fuel.id,
                description="Yard fuel",
                amount=Decimal("10.00"),
                incurred_on=date(2026, 10, 2),
            ),
            PracticeWage(
                user_profile_id=profile.id,
                project_id=gazebo.id,
                staff_id=staff.id,
                ledger_id=fuel.id,
                amount=Decimal("40.00"),
                occurred_on=date(2026, 9, 9),
            ),
            PracticeWage(
                user_profile_id=profile.id,
                project_id=gazebo.id,
                staff_id=staff.id,
                ledger_id=fuel.id,
                amount=Decimal("0.00"),
                occurred_on=date(2026, 9, 9),
            ),
            PracticeTravel(
                user_profile_id=profile.id,
                project_id=gazebo.id,
                staff_id=staff.id,
                ledger_id=fuel.id,
                amount=Decimal("15.00"),
                occurred_on=date(2026, 9, 11),
                notes="Site visit",
            ),
            PracticeEntry(
                user_profile_id=profile.id,
                project_id=gazebo.id,
                entry_type="payment",
                title="Fuel refund",
                amount=Decimal("30.00"),
                occurred_on=date(2026, 9, 18),
                ledger_id=fuel.id,
            ),
        ]
    )
    db.commit()

    report = build_workflow_report(db, profile, calendar_year=2026)
    matrix = report.project_pl
    columns = [col.name for col in matrix.projects]
    gazebo_at = columns.index("Gazebo Bar")
    sales_row = next(row for row in matrix.income_rows if row.ledger_name == "Sales")
    fuel_row = next(row for row in matrix.expense_rows if row.ledger_name == "Fuel")
    assert sales_row.amounts[gazebo_at] == Decimal("1050.00")
    assert fuel_row.amounts[gazebo_at] == Decimal("105.00")
    assert fuel_row.total == Decimal("115.00")

    sales_cell = workflow_project_detail(
        db,
        profile,
        calendar_year=2026,
        ledger_id=sales.id,
        ledger_type="income",
        project=str(gazebo.id),
        all_ledgers=False,
    )
    assert sales_cell.amount == sales_row.amounts[gazebo_at]
    assert [line.number for line in sales_cell.lines if line.kind == "invoice"] == ["INV-A"]
    assert any(line.kind == "payment" and line.amount == Decimal("50.00") for line in sales_cell.lines)
    assert all(line.title != "Linked receipt" for line in sales_cell.lines)

    fuel_cell = workflow_project_detail(
        db,
        profile,
        calendar_year=2026,
        ledger_id=fuel.id,
        ledger_type="expense",
        project=str(gazebo.id),
        all_ledgers=False,
    )
    assert fuel_cell.amount == fuel_row.amounts[gazebo_at]
    assert {line.kind for line in fuel_cell.lines} == {"expense", "salary", "travel", "payment"}

    fuel_total = workflow_project_detail(
        db,
        profile,
        calendar_year=2026,
        ledger_id=fuel.id,
        ledger_type="expense",
        project="total",
        all_ledgers=False,
    )
    assert fuel_total.amount == fuel_row.total
    assert fuel_total.month_label == "Year 2026"

    income_gazebo = workflow_project_detail(
        db,
        profile,
        calendar_year=2026,
        ledger_id=None,
        ledger_type="income",
        project=str(gazebo.id),
        all_ledgers=True,
    )
    assert income_gazebo.ledger_name == "Total income"
    assert income_gazebo.amount == matrix.income_totals[gazebo_at]

    loose = workflow_project_detail(
        db,
        profile,
        calendar_year=2026,
        ledger_id=sales.id,
        ledger_type="income",
        project="none",
        all_ledgers=False,
    )
    assert loose.month_label == "No project"
    assert loose.amount == Decimal("30.00")
    assert [line.number for line in loose.lines] == ["INV-FREE"]
