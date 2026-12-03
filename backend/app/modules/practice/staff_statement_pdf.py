"""Staff statement: wages, loans, and refund lines with RF, project, and paid labels."""

from __future__ import annotations

import io
from datetime import date
from decimal import Decimal

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.modules.practice.schemas import StaffLoanOut, StaffRefundOut, StaffStatementOut, WageOut
from app.services.letterhead import PdfLetterhead
from app.services.money import to_decimal
from app.services.pdf_report import _letterhead_flowables

_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")

_RF_BG = colors.HexColor("#FAE8FF")
_RF_FG = colors.HexColor("#A21CAF")
_PROJECT_BG = colors.HexColor("#E0E7FF")
_PROJECT_FG = colors.HexColor("#3730A3")
_PAID_BG = colors.HexColor("#D1FAE5")
_PAID_FG = colors.HexColor("#047857")
_UNPAID_BG = colors.HexColor("#E0F2FE")
_UNPAID_FG = colors.HexColor("#0369A1")


def _esc(value: object) -> str:
    return (
        str(value or "")
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )


def _rand(value: Decimal | float | int | None) -> str:
    n = to_decimal(value or 0)
    sign = "-" if n < 0 else ""
    return f"{sign}R {abs(n):,.2f}"


def _when(value: date | None) -> str:
    if not value:
        return "—"
    return f"{value.day} {_MONTHS[value.month - 1]} {value.year}"


def _kind_word(source: str) -> str:
    if source == "wage":
        return "Wages"
    if source == "travel":
        return "Travel"
    return "Expense"


def _marks(project_name: str | None, paid: bool, chip, chip_project, chip_paid, chip_unpaid) -> Table:
    """RF, the project name, and Paid or Unpaid, each in its own colour."""
    project = (project_name or "").strip() or "Project"
    status = "Paid" if paid else "Unpaid"
    mini = Table(
        [[
            Paragraph("RF", chip),
            "",
            Paragraph(_esc(project), chip_project),
            "",
            Paragraph(status, chip_paid if paid else chip_unpaid),
        ]],
        colWidths=[12 * mm, 1.5 * mm, 46 * mm, 1.5 * mm, 18 * mm],
    )
    mini.hAlign = "LEFT"
    mini.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (0, 0), _RF_BG),
                ("BACKGROUND", (2, 0), (2, 0), _PROJECT_BG),
                ("BACKGROUND", (4, 0), (4, 0), _PAID_BG if paid else _UNPAID_BG),
                ("TEXTCOLOR", (0, 0), (0, 0), _RF_FG),
                ("TEXTCOLOR", (2, 0), (2, 0), _PROJECT_FG),
                ("TEXTCOLOR", (4, 0), (4, 0), _PAID_FG if paid else _UNPAID_FG),
                ("ALIGN", (0, 0), (-1, -1), "CENTER"),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING", (0, 0), (-1, -1), 3),
                ("RIGHTPADDING", (0, 0), (-1, -1), 3),
                ("TOPPADDING", (0, 0), (-1, -1), 2),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
                ("LEFTPADDING", (1, 0), (1, 0), 0),
                ("RIGHTPADDING", (1, 0), (1, 0), 0),
                ("LEFTPADDING", (3, 0), (3, 0), 0),
                ("RIGHTPADDING", (3, 0), (3, 0), 0),
                ("BOX", (0, 0), (0, 0), 0.4, _RF_FG),
                ("BOX", (2, 0), (2, 0), 0.4, _PROJECT_FG),
                ("BOX", (4, 0), (4, 0), 0.4, _PAID_FG if paid else _UNPAID_FG),
            ]
        )
    )
    return mini


def _wage_heading(row: WageOut) -> str:
    if row.kind == "commission":
        base = "Commission"
    elif row.kind == "absence":
        base = "Absence"
    else:
        base = "Wages"
    if row.is_refund:
        return base
    return f"{base} · {row.project_name or 'Project'}" if row.kind != "wage" else (row.project_name or "Project")


def _wage_note(row: WageOut) -> str:
    if row.kind == "commission":
        return (row.override_reason or "").strip()
    if row.kind == "absence":
        return (row.override_reason or "").strip()
    return (row.notes or "").strip()


def _loan_signed(line: StaffLoanOut) -> Decimal:
    amount = to_decimal(line.amount or 0)
    if (line.direction or "out").strip().lower() == "in":
        return -amount
    return amount


def staff_statement_pdf_bytes(
    *,
    statement: StaffStatementOut,
    company: str | None,
    letterhead: PdfLetterhead | None = None,
) -> bytes:
    staff_name = statement.staff.name or "Staff"
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=12 * mm,
        rightMargin=12 * mm,
        topMargin=12 * mm,
        bottomMargin=14 * mm,
        title=f"Staff statement · {staff_name}",
    )
    ink = colors.HexColor("#1a1a1a")
    muted = colors.HexColor("#333333")
    rule = colors.HexColor("#bdbdbd")
    title = ParagraphStyle("stmtTitle", fontName="Helvetica-Bold", fontSize=14, leading=17, textColor=ink)
    section = ParagraphStyle("stmtSection", fontName="Helvetica-Bold", fontSize=11, leading=14, textColor=ink)
    meta = ParagraphStyle("stmtMeta", fontName="Helvetica", fontSize=9, leading=12, textColor=muted)
    head = ParagraphStyle("stmtHead", fontName="Helvetica-Bold", fontSize=8, leading=10, textColor=ink)
    cell = ParagraphStyle("stmtCell", fontName="Helvetica", fontSize=8, leading=10, textColor=ink)
    cell_r = ParagraphStyle("stmtCellR", parent=cell, alignment=2)
    small = ParagraphStyle("stmtSmall", fontName="Helvetica", fontSize=7.5, leading=9, textColor=muted)
    strong = ParagraphStyle("stmtStrong", fontName="Helvetica-Bold", fontSize=9, leading=12, textColor=ink)
    strong_r = ParagraphStyle("stmtStrongR", parent=strong, alignment=2)
    chip = ParagraphStyle(
        "stmtChipRf", fontName="Helvetica-Bold", fontSize=8, leading=10, alignment=1, textColor=_RF_FG
    )
    chip_project = ParagraphStyle(
        "stmtChipProject",
        fontName="Helvetica-Bold",
        fontSize=8,
        leading=10,
        alignment=1,
        textColor=_PROJECT_FG,
    )
    chip_paid = ParagraphStyle(
        "stmtChipPaid", fontName="Helvetica-Bold", fontSize=8, leading=10, alignment=1, textColor=_PAID_FG
    )
    chip_unpaid = ParagraphStyle(
        "stmtChipUnpaid", fontName="Helvetica-Bold", fontSize=8, leading=10, alignment=1, textColor=_UNPAID_FG
    )

    story: list = []
    if letterhead:
        page_w, _page_h = A4
        story.extend(_letterhead_flowables(letterhead, page_w - 24 * mm))
    story.extend(
        [
            Paragraph("STAFF STATEMENT", title),
            Spacer(1, 2 * mm),
            Paragraph(
                _esc(staff_name if letterhead else " · ".join(part for part in (staff_name, company) if part)),
                meta,
            ),
            Paragraph(
                f"Total wages paid {_rand(statement.totals.spent)} · {statement.totals.count} "
                f"{'payment' if statement.totals.count == 1 else 'payments'}",
                meta,
            ),
            Spacer(1, 4 * mm),
            Paragraph("Refunds", section),
            Spacer(1, 1.5 * mm),
        ]
    )

    refunds = list(statement.refunds or [])
    outstanding = sum((to_decimal(row.amount) for row in refunds if not row.refund_paid), Decimal("0.00"))
    paid_total = sum((to_decimal(row.amount) for row in refunds if row.refund_paid), Decimal("0.00"))
    story.append(
        Paragraph(
            f"Outstanding {_rand(outstanding)} · Paid {_rand(paid_total)}",
            meta,
        )
    )
    story.append(Spacer(1, 2 * mm))

    usable = 186 * mm
    refund_header = [
        Paragraph("Date", head),
        Paragraph("Line", head),
        Paragraph("Amount", head),
    ]
    refund_data: list = [refund_header]
    if not refunds:
        refund_data.append(
            [
                Paragraph("—", cell),
                Paragraph("No refunds yet.", cell),
                Paragraph("", cell_r),
            ]
        )
    for row in refunds:
        refund_data.append(
            [
                Paragraph(_esc(_when(row.occurred_on)), cell),
                _refund_line(row, cell, small, chip, chip_project, chip_paid, chip_unpaid),
                Paragraph(_rand(row.amount), cell_r),
            ]
        )
    refund_table = Table(
        refund_data,
        colWidths=[28 * mm, usable - 56 * mm, 28 * mm],
        repeatRows=1,
        splitByRow=1,
        splitInRow=0,
    )
    refund_table.setStyle(_grid(ink, rule))
    story.append(refund_table)
    story.append(Spacer(1, 6 * mm))
    story.append(Paragraph("Wages paid", section))
    story.append(Spacer(1, 2 * mm))

    wage_header = [
        Paragraph("Date", head),
        Paragraph("Detail", head),
        Paragraph("Wages", head),
        Paragraph("Staff loan", head),
    ]
    wage_data: list = [wage_header]
    lines = _statement_lines(statement)
    wage_total = Decimal("0.00")
    loan_total = Decimal("0.00")
    if not lines:
        wage_data.append(
            [
                Paragraph("—", cell),
                Paragraph("No wages or staff loans yet.", cell),
                Paragraph("—", cell_r),
                Paragraph("—", cell_r),
            ]
        )
    for kind, row in lines:
        if kind == "wage":
            wage = row
            amount = to_decimal(wage.amount or 0)
            wage_total += amount
            note = _wage_note(wage)
            detail: list = []
            if wage.is_refund:
                detail.append(_marks(wage.project_name, bool(wage.refund_paid), chip, chip_project, chip_paid, chip_unpaid))
            detail.append(Paragraph(_esc(_wage_heading(wage)), cell))
            if note:
                detail.append(Paragraph(_esc(note), small))
            if wage.is_refund and wage.refund_paid_on:
                detail.append(Paragraph(_esc(f"Paid on {_when(wage.refund_paid_on)}"), small))
            wage_data.append(
                [
                    Paragraph(_esc(_when(wage.occurred_on)), cell),
                    detail,
                    Paragraph(_rand(amount), cell_r),
                    Paragraph("—", cell_r),
                ]
            )
        else:
            loan = row
            signed = _loan_signed(loan)
            loan_total += signed
            movement = "Loan repaid" if (loan.direction or "out").strip().lower() == "in" else "Staff loan"
            detail = [Paragraph(movement, cell)]
            if (loan.notes or "").strip():
                detail.append(Paragraph(_esc(loan.notes), small))
            wage_data.append(
                [
                    Paragraph(_esc(_when(loan.occurred_on)), cell),
                    detail,
                    Paragraph("—", cell_r),
                    Paragraph(_rand(signed), cell_r),
                ]
            )
    wage_table = Table(
        wage_data,
        colWidths=[28 * mm, usable - 28 * mm - 32 * mm - 32 * mm, 32 * mm, 32 * mm],
        repeatRows=1,
        splitByRow=1,
        splitInRow=0,
    )
    wage_table.setStyle(_grid(ink, rule))
    story.append(wage_table)
    story.append(Spacer(1, 3 * mm))
    totals = Table(
        [
            [Paragraph("Total wages", strong), Paragraph(_rand(wage_total), strong_r)],
            [Paragraph("Staff loan balance", strong), Paragraph(_rand(loan_total), strong_r)],
        ],
        colWidths=[48 * mm, 36 * mm],
        hAlign="RIGHT",
    )
    totals.setStyle(
        TableStyle(
            [
                ("ALIGN", (1, 0), (1, -1), "RIGHT"),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("TOPPADDING", (0, 0), (-1, -1), 2),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
                ("BACKGROUND", (0, 0), (-1, -1), colors.white),
            ]
        )
    )
    story.append(totals)
    doc.build(story)
    return buf.getvalue()


def _refund_line(row: StaffRefundOut, cell, small, chip, chip_project, chip_paid, chip_unpaid) -> list:
    bits: list = [
        _marks(row.project_name, bool(row.refund_paid), chip, chip_project, chip_paid, chip_unpaid),
        Paragraph(_esc(row.label or _kind_word(row.source)), cell),
        Paragraph(_esc(_kind_word(row.source)), small),
    ]
    if row.refund_paid and row.refund_paid_on:
        bits.append(Paragraph(_esc(f"Paid on {_when(row.refund_paid_on)}"), small))
    return bits


def _statement_lines(statement: StaffStatementOut) -> list[tuple[str, WageOut | StaffLoanOut]]:
    ranked: list[tuple[date, int, int, str, WageOut | StaffLoanOut]] = []
    for wage in statement.wages or []:
        ranked.append((wage.occurred_on or date.min, 0, wage.id, "wage", wage))
    for loan in statement.loans or []:
        ranked.append((loan.occurred_on or date.min, 1, loan.id, "loan", loan))
    ranked.sort(key=lambda item: (item[0], item[1], item[2]))
    return [(kind, row) for _when_on, _group, _row_id, kind, row in ranked]


def _grid(ink, rule) -> TableStyle:
    return TableStyle(
        [
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#f3f3f3")),
            ("TEXTCOLOR", (0, 0), (-1, -1), ink),
            ("ALIGN", (-1, 1), (-1, -1), "RIGHT"),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("GRID", (0, 0), (-1, -1), 0.3, rule),
            ("LEFTPADDING", (0, 0), (-1, -1), 3),
            ("RIGHTPADDING", (0, 0), (-1, -1), 3),
            ("TOPPADDING", (0, 0), (-1, -1), 3),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
            ("BACKGROUND", (0, 1), (-1, -1), colors.white),
        ]
    )
