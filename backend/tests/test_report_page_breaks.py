"""Report tables stay inside the page and a long budget keeps every row."""

from datetime import date
from decimal import Decimal

import pypdfium2 as pdfium
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm

from app.schemas import PLLineItem, PLReport
from app.services.pdf_report import fit_col_widths, generate_period_report_pdf


def _line(number: int, name: str) -> PLLineItem:
    return PLLineItem(
        ledger_id=number,
        ledger_name=name,
        ledger_type="expense",
        amount=Decimal("10.00"),
        budget=Decimal("12.00"),
        variance=Decimal("-2.00"),
        budget_pct=Decimal("83"),
        traffic_light="amber",
    )


def _report(names: list[str]) -> PLReport:
    lines = [_line(index + 1, name) for index, name in enumerate(names)]
    total = Decimal("10.00") * len(lines)
    return PLReport(
        period_label="FY 2026/27",
        date_from=date(2026, 3, 1),
        date_to=date(2027, 2, 28),
        currency="ZAR",
        income_lines=[],
        expense_lines=lines,
        total_income=Decimal("0"),
        total_expenses=total,
        net_result=-total,
    )


def _text(pdf: bytes) -> tuple[int, str]:
    doc = pdfium.PdfDocument(pdf)
    try:
        text = "".join(doc[i].get_textpage().get_text_bounded() for i in range(len(doc)))
        return len(doc), text
    finally:
        doc.close()


def test_budget_columns_fit_the_printable_width():
    usable = A4[0] - 30 * mm
    raw = [70 * mm, 28 * mm, 28 * mm, 28 * mm, 18 * mm, 18 * mm]
    fitted = fit_col_widths(raw, usable)
    assert sum(raw) > usable
    assert abs(sum(fitted) - usable) < 0.5


def test_a_long_budget_keeps_the_first_and_last_rows():
    long_name = "North site variance order timber account"
    names = [f"Ledger {index:02d}" for index in range(1, 46)]
    names[10] = long_name
    pages, text = _text(generate_period_report_pdf(_report(names), report_type="budget"))
    assert pages >= 2
    assert "Ledger 01" in text
    assert "Ledger 45" in text
    assert long_name in text
    assert "Expense total (context)" in text
    assert "AMBER" in text


def test_a_short_budget_stays_on_one_page():
    pages, text = _text(
        generate_period_report_pdf(_report(["Timber", "Hardware"]), report_type="budget")
    )
    assert pages == 1
    assert "Timber" in text
    assert "Hardware" in text
