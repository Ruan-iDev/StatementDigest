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
from app.modules.practice.schemas import StaffLoanCreate, StaffLoanUpdate
from app.modules.practice.staff import (
    create_staff_loan,
    delete_staff_loan,
    staff_loan_pdf,
    staff_statement,
    staff_statement_pdf,
    update_staff_loan,
)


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
    assert saved.direction == "out"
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


def test_repayment_and_correction_stay_on_the_loan_record():
    db, profile, staff = _db()
    lent = create_staff_loan(
        staff.id,
        StaffLoanCreate(amount=Decimal("2000"), occurred_on=date(2026, 4, 4), notes="Tools"),
        db,
        profile.id,
    )
    repaid = create_staff_loan(
        staff.id,
        StaffLoanCreate(
            amount=Decimal("500"),
            occurred_on=date(2026, 5, 1),
            notes="Cash back",
            direction="in",
        ),
        db,
        profile.id,
    )
    assert repaid.direction == "in"
    corrected = update_staff_loan(
        staff.id,
        lent.id,
        StaffLoanUpdate(
            amount=Decimal("1800"),
            occurred_on=date(2026, 4, 5),
            notes="Tools, corrected",
            direction="out",
        ),
        db,
        profile.id,
    )
    assert corrected.amount == Decimal("1800.00")
    assert corrected.notes == "Tools, corrected"
    assert corrected.occurred_on == date(2026, 4, 5)

    loans = staff_statement(staff.id, db, profile.id).loans
    assert [(row.direction, row.amount) for row in loans] == [
        ("out", Decimal("1800.00")),
        ("in", Decimal("500.00")),
    ]
    with pytest.raises(HTTPException) as caught:
        update_staff_loan(
            staff.id,
            lent.id,
            StaffLoanUpdate(amount=Decimal("0"), direction="out"),
            db,
            profile.id,
        )
    assert caught.value.status_code == 400
    with pytest.raises(HTTPException) as caught:
        update_staff_loan(
            staff.id,
            lent.id,
            StaffLoanUpdate(amount=Decimal("10"), direction="sideways"),
            db,
            profile.id,
        )
    assert caught.value.status_code == 400


def test_loan_record_pdf_lists_ins_outs_and_outstanding():
    db, profile, staff = _db()
    create_staff_loan(
        staff.id,
        StaffLoanCreate(amount=Decimal("2000"), occurred_on=date(2026, 4, 4), notes="Tools"),
        db,
        profile.id,
    )
    create_staff_loan(
        staff.id,
        StaffLoanCreate(amount=Decimal("500"), occurred_on=date(2026, 5, 1), direction="in"),
        db,
        profile.id,
    )
    profile.profile_type = "business"
    profile.business_name = "Flavour Factory"
    profile.address_line1 = "12 Main Road"
    profile.vat_number = "4001234567"
    db.commit()
    response = staff_loan_pdf(staff.id, db, profile)
    pdf_bytes = response.body
    assert pdf_bytes.startswith(b"%PDF")
    disposition = response.headers["content-disposition"]
    assert disposition.startswith('inline; filename="Staff Loan Recon: Thabo - ')
    assert disposition.endswith('.pdf"')
    import pypdfium2 as pdfium

    pdf = pdfium.PdfDocument(pdf_bytes)
    try:
        text = "".join(pdf[i].get_textpage().get_text_bounded() for i in range(len(pdf)))
    finally:
        pdf.close()
    flat = text.replace(",", "").replace(" ", "")
    assert "Thabo" in text
    assert "Flavour Factory" in text
    assert "12 Main Road" in text
    assert "4001234567" in text
    assert "Outstanding" in text
    assert "1500.00" in flat


def test_staff_statement_pdf_labels_each_refund():
    db, profile, staff = _db()
    project = db.query(PracticeProject).one()
    ledger = PracticeLedger(
        user_profile_id=profile.id,
        name="Site costs",
        type="expense",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add(ledger)
    db.flush()
    db.add(
        PracticeExpense(
            user_profile_id=profile.id,
            project_id=project.id,
            ledger_id=ledger.id,
            description="Paint",
            amount=Decimal("80.00"),
            incurred_on=date(2026, 4, 2),
            is_refund=True,
            staff_id=staff.id,
            refund_paid=False,
            is_archived=False,
            created_at=datetime.utcnow(),
        )
    )
    db.add(
        PracticeExpense(
            user_profile_id=profile.id,
            project_id=project.id,
            ledger_id=ledger.id,
            description="Fuel top-up",
            amount=Decimal("40.00"),
            incurred_on=date(2026, 4, 3),
            is_refund=True,
            staff_id=staff.id,
            refund_paid=True,
            refund_paid_on=date(2026, 4, 8),
            is_archived=False,
            created_at=datetime.utcnow(),
        )
    )
    db.add(
        PracticeWage(
            user_profile_id=profile.id,
            project_id=project.id,
            staff_id=staff.id,
            amount=Decimal("200.00"),
            occurred_on=date(2026, 3, 18),
            notes="Site boots",
            is_refund=True,
            refund_staff_id=staff.id,
            refund_paid=True,
            refund_paid_on=date(2026, 3, 20),
            created_at=datetime.utcnow(),
        )
    )
    profile.profile_type = "business"
    profile.business_name = "Flavour Factory"
    db.commit()

    response = staff_statement_pdf(staff.id, db, profile)
    pdf_bytes = response.body
    assert pdf_bytes.startswith(b"%PDF")
    disposition = response.headers["content-disposition"]
    assert disposition.startswith('inline; filename="Staff statement: Thabo - ')
    assert disposition.endswith('.pdf"')

    import pypdfium2 as pdfium

    pdf = pdfium.PdfDocument(pdf_bytes)
    try:
        text = "".join(pdf[i].get_textpage().get_text_bounded() for i in range(len(pdf)))
    finally:
        pdf.close()

    assert text.count("RF") >= 4
    assert "Shopfront" in text
    assert "Paint" in text
    assert "Fuel top-up" in text
    assert "Site boots" in text
    assert "Unpaid" in text
    assert "Paid" in text
    assert "line-through" not in text
