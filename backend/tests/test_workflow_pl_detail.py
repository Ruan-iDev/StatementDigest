"""Profit and loss drill-down lists the captures that add up to the cell."""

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
    PracticeParty,
    PracticeLedger,
    PracticeProject,
    PracticeStaff,
    PracticeTravel,
    PracticeWage,
)
from app.modules.practice.overview import build_workflow_report, workflow_pl_detail


def _books():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(
        bind=engine,
        tables=[
            UserProfile.__table__,
            PracticeLedger.__table__,
            PracticeProject.__table__,
            PracticeDocument.__table__,
            PracticeParty.__table__,
            PracticeExpense.__table__,
            PracticeEntry.__table__,
            PracticeStaff.__table__,
            PracticeWage.__table__,
            PracticeTravel.__table__,
        ],
    )
    db = sessionmaker(bind=engine, autoflush=False)()
    profile = UserProfile(name="Books", fy_start_month=3, currency="ZAR")
    other = UserProfile(name="Other", fy_start_month=3, currency="ZAR")
    db.add_all([profile, other])
    db.flush()
    sales = PracticeLedger(user_profile_id=profile.id, name="Sales / Invoice Income", type="income")
    fuel = PracticeLedger(user_profile_id=profile.id, name="Fuel", type="expense")
    db.add_all([sales, fuel])
    db.flush()
    project = PracticeProject(user_profile_id=profile.id, name="Gazebo Bar", status="open")
    db.add(project)
    db.flush()
    staff = PracticeStaff(user_profile_id=profile.id, name="Ada")
    db.add(staff)
    db.flush()

    def invoice(number, title, amount, issued, ledger_id, status="draft", archived=False, owner=None):
        db.add(
            PracticeDocument(
                user_profile_id=(owner or profile).id,
                kind="invoice",
                number=number,
                title=title,
                amount=Decimal(amount),
                issued_on=issued,
                project_id=project.id if owner is None else None,
                income_ledger_id=ledger_id,
                status=status,
                is_archived=archived,
            )
        )

    invoice("INV-A", "September A", "1000.00", date(2026, 9, 15), sales.id)
    invoice("INV-B", "September B", "500.00", date(2026, 9, 2), sales.id)
    invoice("INV-OCT", "October", "9999.00", date(2026, 10, 8), sales.id)
    invoice("INV-VOID", "Voided", "50.00", date(2026, 9, 10), sales.id, status="void")
    invoice("INV-OLD", "Archived", "12.00", date(2026, 9, 11), sales.id, archived=True)
    invoice("INV-FREE", "No ledger", "7.00", date(2026, 9, 5), None)
    invoice("INV-ELSE", "Other books", "77.00", date(2026, 9, 6), sales.id, owner=other)
    db.add(
        PracticeDocument(
            user_profile_id=profile.id,
            kind="quote",
            number="QTE-1",
            title="Not income",
            amount=Decimal("80.00"),
            issued_on=date(2026, 9, 12),
            income_ledger_id=sales.id,
            status="draft",
        )
    )
    db.flush()
    linked = (
        db.query(PracticeDocument)
        .filter(PracticeDocument.number == "INV-A")
        .one()
    )
    db.add_all(
        [
            PracticeEntry(
                user_profile_id=profile.id,
                project_id=project.id,
                entry_type="payment",
                title="Payment · Sales / Invoice Income",
                amount=Decimal("200.00"),
                occurred_on=date(2026, 9, 20),
                ledger_id=sales.id,
                document_id=linked.id,
                document_ids=[linked.id],
            ),
            PracticeEntry(
                user_profile_id=profile.id,
                project_id=project.id,
                entry_type="payment",
                title="Payment with no ledger",
                amount=Decimal("1000.00"),
                occurred_on=date(2026, 9, 21),
                ledger_id=None,
            ),
            PracticeExpense(
                user_profile_id=profile.id,
                project_id=project.id,
                ledger_id=fuel.id,
                description="Diesel",
                vendor_name="Pump",
                amount=Decimal("80.00"),
                incurred_on=date(2026, 9, 3),
            ),
            PracticeExpense(
                user_profile_id=profile.id,
                project_id=project.id,
                ledger_id=fuel.id,
                description="October fuel",
                amount=Decimal("10.00"),
                incurred_on=date(2026, 10, 2),
            ),
            PracticeExpense(
                user_profile_id=profile.id,
                project_id=project.id,
                ledger_id=fuel.id,
                description="Archived fuel",
                amount=Decimal("9.00"),
                incurred_on=date(2026, 9, 4),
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
            PracticeWage(
                user_profile_id=profile.id,
                project_id=project.id,
                staff_id=staff.id,
                ledger_id=fuel.id,
                amount=Decimal("0.00"),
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
                notes="Site visit",
            ),
            PracticeTravel(
                user_profile_id=profile.id,
                project_id=project.id,
                staff_id=staff.id,
                ledger_id=fuel.id,
                amount=Decimal("0.00"),
                occurred_on=date(2026, 9, 11),
            ),
        ]
    )
    db.commit()
    return db, profile, sales, fuel


def _row(report, name, kind):
    rows = report.month_pl.income_rows if kind == "income" else report.month_pl.expense_rows
    return next(row for row in rows if row.ledger_name == name)


def test_september_sales_lines_match_the_profit_and_loss_cell():
    db, profile, sales, fuel = _books()
    report = build_workflow_report(db, profile, fy_start_year=2026)
    sales_row = _row(report, "Sales / Invoice Income", "income")
    detail = workflow_pl_detail(
        db,
        profile,
        fy_start_year=2026,
        ledger_id=sales.id,
        ledger_type="income",
        month="2026-09",
    )
    assert detail.ledger_name == "Sales / Invoice Income"
    assert detail.month_label == "Sep 2026"
    assert [line.number for line in detail.lines] == ["INV-B", "INV-A", None]
    assert [line.kind for line in detail.lines] == ["invoice", "invoice", "payment"]
    assert detail.lines[2].document_id is not None
    assert detail.lines[2].title == "Payment · Sales / Invoice Income"
    assert detail.amount == sales_row.amounts[6] == Decimal("1700.00")
    assert sum((line.amount for line in detail.lines), Decimal("0")) == sales_row.amounts[6]

    year = workflow_pl_detail(
        db,
        profile,
        fy_start_year=2026,
        ledger_id=sales.id,
        ledger_type="income",
        month="total",
    )
    assert year.amount == sales_row.total == Decimal("11699.00")
    assert "INV-OCT" in [line.number for line in year.lines]
    assert "INV-VOID" not in [line.number for line in year.lines]

    fuel_row = _row(report, "Fuel", "expense")
    fuel_detail = workflow_pl_detail(
        db,
        profile,
        fy_start_year=2026,
        ledger_id=fuel.id,
        ledger_type="expense",
        month="2026-09",
    )
    assert [line.kind for line in fuel_detail.lines] == ["expense", "salary", "travel", "payment"]
    assert fuel_detail.lines[0].title == "Diesel · Pump"
    assert fuel_detail.lines[1].title == "Wages · Ada"
    assert fuel_detail.lines[2].title == "Site visit · Ada"
    assert fuel_detail.lines[3].amount == Decimal("-30.00")
    assert fuel_detail.amount == fuel_row.amounts[6] == Decimal("105.00")

    fuel_year = workflow_pl_detail(
        db,
        profile,
        fy_start_year=2026,
        ledger_id=fuel.id,
        ledger_type="expense",
        month="total",
    )
    assert fuel_year.amount == fuel_row.total == Decimal("115.00")

    free = workflow_pl_detail(
        db,
        profile,
        fy_start_year=2026,
        ledger_id=None,
        ledger_type="income",
        month="2026-09",
    )
    assert free.ledger_name == "Unassigned"
    assert [line.number for line in free.lines] == ["INV-FREE"]
    assert free.amount == Decimal("7.00")


def test_a_month_outside_the_financial_year_is_refused():
    db, profile, sales, _fuel = _books()
    try:
        workflow_pl_detail(
            db,
            profile,
            fy_start_year=2026,
            ledger_id=sales.id,
            ledger_type="income",
            month="2025-09",
        )
    except ValueError:
        return
    raise AssertionError("September 2025 is not in the 2026 financial year")
