"""Work Flow report PDFs. By project fills a landscape sheet and grows wider when it must."""

import re
from datetime import date
from decimal import Decimal

from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.units import mm

from app.modules.practice.report_pdf import project_sheet_size, workflow_report_pdf
from app.modules.practice.schemas import (
    StatementTotals,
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
    for view in ("workflow", "ledgers", "pl"):
        pdf = workflow_report_pdf(report, view)
        assert pdf.startswith(b"%PDF")
        width, height = _media_box(pdf)
        if view == "pl":
            assert width > height
        else:
            assert abs(width - portrait_w) < 1
            assert abs(height - portrait_h) < 1


def test_project_columns_stretch_to_the_landscape_sheet():
    page_w, _page_h, widths = project_sheet_size(3)
    landscape_w, _landscape_h = landscape(A4)
    assert abs(page_w - landscape_w) < 1
    assert abs(sum(widths) - (landscape_w - 20 * mm)) < 1
    assert widths[1] > 26 * mm
