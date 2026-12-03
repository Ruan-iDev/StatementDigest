"""Work Flow report PDFs. By project fills a landscape sheet and grows wider when it must."""

import re
from datetime import date
from decimal import Decimal

from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.units import mm

from app.modules.practice.report_pdf import project_sheet_size, workflow_report_pdf
from app.modules.practice.schemas import (
    StatementTotals,
    WorkflowMonthCol,
    WorkflowMonthPLOut,
    WorkflowProjectCol,
    WorkflowProjectLedgerRow,
    WorkflowProjectPLOut,
    WorkflowReportOut,
)


def _report(projects: int) -> WorkflowReportOut:
    columns = [WorkflowProjectCol(project_id=i + 1, name=f"Job {i + 1}") for i in range(projects)]
    amounts = [Decimal("100.00")] * projects
    income = [
        WorkflowProjectLedgerRow(
            ledger_id=1,
            ledger_name="Sales",
            ledger_type="income",
            amounts=amounts,
            total=Decimal("100.00") * projects,
        )
    ]
    return WorkflowReportOut(
        currency="ZAR",
        fy_start_month=3,
        primary_fy_start_year=2026,
        primary_label="2026/27",
        date_from=date(2026, 3, 1),
        date_to=date(2027, 2, 28),
        calendar_year=2026,
        calendar_label="Year 2026",
        totals=StatementTotals(
            quotes=Decimal("0"),
            invoices=Decimal("100.00") * projects,
            expenses=Decimal("0"),
            net=Decimal("100.00") * projects,
        ),
        project_pl=WorkflowProjectPLOut(
            projects=columns,
            income_rows=income,
            income_totals=amounts,
            total_income=Decimal("100.00") * projects,
            total_net=Decimal("100.00") * projects,
        ),
    )


def _media_box(pdf: bytes) -> tuple[float, float]:
    match = re.search(rb"/MediaBox\s*\[\s*0\s+0\s+([0-9.]+)\s+([0-9.]+)\s*\]", pdf)
    assert match, pdf[:400]
    return float(match.group(1)), float(match.group(2))


def test_by_project_pdf_fills_landscape_and_widens_when_the_columns_need_it():
    landscape_w, landscape_h = landscape(A4)
    few = workflow_report_pdf(_report(2), "projects", company="Flow")
    assert few.startswith(b"%PDF")
    width, height = _media_box(few)
    assert abs(width - landscape_w) < 1
    assert abs(height - landscape_h) < 1
    assert width > height

    many = workflow_report_pdf(_report(18), "projects")
    wide, tall = _media_box(many)
    assert abs(tall - landscape_h) < 1
    assert wide > landscape_w + 10


def test_other_report_pdfs_are_portrait():
    report = _report(1)
    portrait_w, portrait_h = A4
    for view in ("workflow", "ledgers", "pl", "suppliers"):
        pdf = workflow_report_pdf(report, view)
        assert pdf.startswith(b"%PDF")
        width, height = _media_box(pdf)
        if view in ("pl", "suppliers"):
            assert width > height
        else:
            assert abs(width - portrait_w) < 1
            assert abs(height - portrait_h) < 1


def test_every_report_pdf_prints_the_company_letterhead():
    import pypdfium2 as pdfium

    from app.services.letterhead import PdfLetterhead

    letterhead = PdfLetterhead(
        profile_type="business",
        title_name="Flavour Factory",
        lines=["12 Main Road", "VAT no: 4001234567"],
    )
    report = _report(2)
    for view in ("workflow", "ledgers", "pl", "projects", "suppliers"):
        pdf = workflow_report_pdf(report, view, company="Flow", letterhead=letterhead)
        assert pdf.startswith(b"%PDF")
        doc = pdfium.PdfDocument(pdf)
        try:
            text = "".join(doc[i].get_textpage().get_text_bounded() for i in range(len(doc)))
        finally:
            doc.close()
        assert "Flavour Factory" in text
        assert "12 Main Road" in text
        assert "VAT no: 4001234567" in text

    wide = workflow_report_pdf(_report(18), "projects", company="Flow", letterhead=letterhead)
    assert wide.startswith(b"%PDF")
    doc = pdfium.PdfDocument(wide)
    try:
        text = "".join(doc[i].get_textpage().get_text_bounded() for i in range(len(doc)))
    finally:
        doc.close()
    assert "Flavour Factory" in text
    assert "12 Main Road" in text


def _drawing(pdf: bytes) -> str:
    import base64
    import re
    import zlib

    match = re.search(rb"stream\r?\n(.*?)endstream", pdf, re.S)
    assert match
    raw = match.group(1).strip()
    if raw.endswith(b"~>"):
        raw = base64.a85decode(raw, adobe=True)
    return zlib.decompress(raw).decode("latin1")


def test_profit_and_loss_pdf_prints_negative_net_in_red():
    months = [
        WorkflowMonthCol(month_index=0, month="03", month_name="Mar", label="Mar 2026"),
        WorkflowMonthCol(month_index=1, month="04", month_name="Apr", label="Apr 2026"),
    ]
    report = _report(1)
    report.month_pl = WorkflowMonthPLOut(
        months=months,
        month_net_totals=[Decimal("-300.00"), Decimal("100.00")],
        net_result=Decimal("-200.00"),
    )
    drawing = _drawing(workflow_report_pdf(report, "pl", company="Flow"))
    loss = ".862745 .14902 .14902 rg"
    assert "(-ZAR 300.00)" in drawing
    assert "(-ZAR 200.00)" in drawing
    assert "(ZAR 100.00)" in drawing
    assert drawing.count(loss) >= 2
    profit = _report(1)
    profit.month_pl = WorkflowMonthPLOut(
        months=months,
        month_net_totals=[Decimal("100.00"), Decimal("50.00")],
        net_result=Decimal("150.00"),
    )
    assert loss not in _drawing(workflow_report_pdf(profit, "pl", company="Flow"))


def test_project_columns_stretch_to_the_landscape_sheet():
    page_w, _page_h, widths = project_sheet_size(3)
    landscape_w, _landscape_h = landscape(A4)
    assert abs(page_w - landscape_w) < 1
    assert abs(sum(widths) - (landscape_w - 20 * mm)) < 1
    assert widths[1] > 26 * mm
