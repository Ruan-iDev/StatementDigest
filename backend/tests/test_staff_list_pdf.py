"""Staff refund and wage PDFs run from the first line through today and split on whole rows."""

import re
from datetime import date, datetime
from decimal import Decimal

import pypdfium2 as pdfium
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import UserProfile
from app.modules.practice.models import (
    PracticeExpense,
    PracticeLedger,
    PracticeProject,
    PracticeTravel,
    PracticeStaff,
    PracticeStaffLoan,
    PracticeStaffWageHistory,
    PracticeWage,
)
from app.modules.practice.schemas import StaffRefundOut
from app.modules.practice.staff import staff_refunds_pdf, staff_wages_pdf
from app.modules.practice.staff_list_pdf import staff_refunds_pdf_bytes, staff_wages_pdf_bytes
from app.services.letterhead import PdfLetterhead


def _pages(pdf: bytes) -> list[str]:
    doc = pdfium.PdfDocument(pdf)
    try:
        return [doc[i].get_textpage().get_text_bounded() for i in range(len(doc))]
    finally:
        doc.close()


def _lowest_content(pdf: bytes, skip_footer: str) -> list[float]:
    """Bottom of each page's text, ignoring the page-number footer."""
    doc = pdfium.PdfDocument(pdf)
    bottoms: list[float] = []
    try:
        for index in range(len(doc)):
            textpage = doc[index].get_textpage()
            lowest = None
            for rect_index in range(textpage.count_rects()):
                left, bottom, right, top = textpage.get_rect(rect_index)
                sample = textpage.get_text_bounded(left, bottom, right, top) or ""
                if "Page " in sample and " of " in sample:
                    continue
                if sample.strip() == skip_footer:
                    continue
                if lowest is None or bottom < lowest:
                    lowest = bottom
            bottoms.append(lowest if lowest is not None else 0.0)
    finally:
        doc.close()
    return bottoms


def _money_near(text: str, label: str) -> str | None:
    match = re.search(rf"{label}.{{0,80}}?R\s*([\d,]+\.\d{{2}})", text, re.S)
    return match.group(1) if match else None


def test_short_refund_list_stays_on_one_page_from_day_one():
    today = date(2026, 11, 25)
    pdf = staff_refunds_pdf_bytes(
        staff_name="Thabo Maseko",
        today=today,
        company="Flavour Factory",
        letterhead=PdfLetterhead(
            profile_type="business",
            title_name="Flavour Factory",
            lines=["12 Main Road", "VAT no: 4001234567"],
        ),
        lines=[
            StaffRefundOut(
                source="expense",
                id=1,
                project_id=1,
                project_name="Shopfront",
                label="Paint",
                amount=Decimal("80.00"),
                occurred_on=date(2026, 4, 2),
                refund_paid=False,
            ),
            StaffRefundOut(
                source="travel",
                id=2,
                project_id=1,
                project_name="Shopfront",
                label="Site run",
                amount=Decimal("40.00"),
                occurred_on=date(2026, 4, 3),
                refund_paid=True,
                refund_paid_on=date(2026, 4, 8),
            ),
        ],
    )
    pages = _pages(pdf)
    assert len(pages) == 1
    text = pages[0]
    assert "STAFF REFUNDS" in text
    assert "Flavour Factory" in text
    assert "From 2 Apr 2026 to 25 Nov 2026" in text
    assert "Paint" in text
    assert "Site run" in text
    assert "Unpaid" in text
    assert "Paid" in text
    assert "Carried forward" not in text
    assert "Brought forward" not in text
    flat = text.replace(",", "").replace(" ", "")
    assert "80.00" in flat
    assert "40.00" in flat
    assert "120.00" in flat


def test_long_refund_list_splits_on_whole_rows():
    today = date(2026, 11, 25)
    lines = [
        StaffRefundOut(
            source="expense",
            id=index,
            project_id=1,
            project_name="Shopfront",
            label=f"Line {index:03d}",
            amount=Decimal("10.00"),
            occurred_on=date(2026, 1, 1),
            refund_paid=False,
        )
        for index in range(1, 71)
    ]
    pdf = staff_refunds_pdf_bytes(
        staff_name="Thabo Maseko",
        today=today,
        lines=lines,
        letterhead=PdfLetterhead(profile_type="business", title_name="Flavour Factory", lines=["12 Main Road"]),
    )
    pages = _pages(pdf)
    assert len(pages) >= 2
    joined = "\n".join(pages)
    assert "From 1 Jan 2026 to 25 Nov 2026" in pages[0]
    assert "From 1 Jan 2026 to 25 Nov 2026" in pages[1]
    assert "Carried forward" in pages[0]
    assert "Brought forward" in pages[1]
    assert "Line 001" in pages[0]
    assert "Line 001" not in pages[1]
    assert "Line 070" in pages[-1]
    assert "Line 070" not in pages[0]
    for index in range(1, 71):
        label = f"Line {index:03d}"
        assert sum(label in page for page in pages) == 1
    carried = _money_near(pages[0], "Carried forward")
    brought = _money_near(pages[1], "Brought forward")
    assert carried is not None and carried == brought
    assert "700.00" in joined.replace(",", "").replace(" ", "")
    assert "Page 1 of" in pages[0]
    assert f"Page {len(pages)} of {len(pages)}" in pages[-1]
    for bottom in _lowest_content(pdf, "Thabo Maseko"):
        assert bottom > 12 * 2.83465


def test_wages_pdf_keeps_loans_off_and_runs_to_today():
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
        name="Thabo Maseko",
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
    ledger = PracticeLedger(
        user_profile_id=profile.id,
        name="Wages",
        type="expense",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add(ledger)
    db.flush()
    db.add(
        PracticeWage(
            user_profile_id=profile.id,
            project_id=project.id,
            staff_id=staff.id,
            ledger_id=ledger.id,
            amount=Decimal("1050.00"),
            days=Decimal("3"),
            rate_amount=Decimal("350.00"),
            rate_period="day",
            occurred_on=date(2026, 3, 12),
            notes="Site days",
            created_at=datetime.utcnow(),
        )
    )
    db.add(
        PracticeWage(
            user_profile_id=profile.id,
            project_id=project.id,
            staff_id=staff.id,
            amount=Decimal("200.00"),
            kind="commission",
            override_reason="Profit split",
            occurred_on=date(2026, 6, 1),
            created_at=datetime.utcnow(),
        )
    )
    db.add(
        PracticeStaffLoan(
            user_profile_id=profile.id,
            staff_id=staff.id,
            amount=Decimal("500.00"),
            direction="out",
            occurred_on=date(2026, 4, 4),
            notes="Tools float",
            created_at=datetime.utcnow(),
        )
    )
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
    profile.profile_type = "business"
    profile.business_name = "Flavour Factory"
    profile.address_line1 = "12 Main Road"
    profile.vat_number = "4001234567"
    db.commit()

    wages = staff_wages_pdf(staff.id, db, profile)
    assert wages.body.startswith(b"%PDF")
    disposition = wages.headers["content-disposition"]
    assert disposition.startswith('inline; filename="Staff wages: Thabo Maseko - ')
    assert disposition.endswith('.pdf"')
    wage_text = "\n".join(_pages(wages.body))
    assert "STAFF WAGES" in wage_text
    assert "Flavour Factory" in wage_text
    assert "12 Main Road" in wage_text
    assert "From 12 Mar 2026 to" in wage_text
    assert "Site days" in wage_text
    assert "3 days" in wage_text
    assert "Profit split" in wage_text
    assert "Tools float" not in wage_text
    assert "1250.00" in wage_text.replace(",", "").replace(" ", "")
    assert "Carried forward" not in wage_text

    refunds = staff_refunds_pdf(staff.id, db, profile)
    assert refunds.headers["content-disposition"].startswith('inline; filename="Staff refunds: Thabo Maseko - ')
    refund_text = "\n".join(_pages(refunds.body))
    assert "STAFF REFUNDS" in refund_text
    assert "Paint" in refund_text
    assert "From 2 Apr 2026 to" in refund_text
    assert "Unpaid" in refund_text
    assert "80.00" in refund_text.replace(",", "").replace(" ", "")
    assert "Site days" not in refund_text

    empty = staff_wages_pdf_bytes(staff_name="Thabo Maseko", lines=[], today=date(2026, 11, 25))
    empty_text = "\n".join(_pages(empty))
    assert "No wages yet." in empty_text
    assert "From day one to 25 Nov 2026" in empty_text
