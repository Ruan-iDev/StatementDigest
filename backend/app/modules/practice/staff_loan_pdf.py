"""White staff loan record: money lent, money paid back, and the balance still owed."""

from __future__ import annotations

import io
from datetime import date
from decimal import Decimal

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.modules.practice.schemas import StaffLoanOut
from app.services.letterhead import PdfLetterhead
from app.services.money import to_decimal
from app.services.pdf_report import _letterhead_flowables, fit_col_widths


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
    return value.strftime("%d %b %Y")


def _signed(line: StaffLoanOut) -> Decimal:
    amount = to_decimal(line.amount or 0)
    if (line.direction or "out").strip().lower() == "in":
        return -amount
    return amount


def staff_loan_pdf_bytes(
    *,
    staff_name: str,
    company: str | None,
    lines: list[StaffLoanOut],
    letterhead: PdfLetterhead | None = None,
) -> bytes:
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=12 * mm,
        rightMargin=12 * mm,
        topMargin=12 * mm,
        bottomMargin=14 * mm,
        title=f"Staff loan · {staff_name}",
    )
    ink = colors.HexColor("#1a1a1a")
    muted = colors.HexColor("#333333")
    rule = colors.HexColor("#bdbdbd")
    title = ParagraphStyle("loanTitle", fontName="Helvetica-Bold", fontSize=14, leading=17, textColor=ink)
    meta = ParagraphStyle("loanMeta", fontName="Helvetica", fontSize=9, leading=12, textColor=muted)
    head = ParagraphStyle("loanHead", fontName="Helvetica-Bold", fontSize=8, leading=10, textColor=ink)
    cell = ParagraphStyle("loanCell", fontName="Helvetica", fontSize=8, leading=10, textColor=ink)
    cell_r = ParagraphStyle("loanCellR", parent=cell, alignment=2)
    strong = ParagraphStyle("loanStrong", fontName="Helvetica-Bold", fontSize=9, leading=12, textColor=ink)
    strong_r = ParagraphStyle("loanStrongR", parent=strong, alignment=2)

    story: list = []
    if letterhead:
        page_w, _page_h = A4
        story.extend(_letterhead_flowables(letterhead, page_w - 24 * mm))
    story.extend(
        [
            Paragraph("STAFF LOAN RECORD", title),
            Spacer(1, 2 * mm),
            Paragraph(
                _esc(staff_name if letterhead else " · ".join(part for part in (staff_name, company) if part)),
                meta,
            ),
            Paragraph("Out is money lent. In is money paid back. Outstanding is what is still owed.", meta),
            Spacer(1, 4 * mm),
        ]
    )

    header = [
        Paragraph("Date", head),
        Paragraph("Movement", head),
        Paragraph("Note", head),
        Paragraph("Out", head),
        Paragraph("In", head),
        Paragraph("Balance", head),
    ]
    data = [header]
    balance = Decimal("0.00")
    lent = Decimal("0.00")
    repaid = Decimal("0.00")
    for line in lines:
        amount = to_decimal(line.amount or 0).quantize(Decimal("0.01"))
        incoming = (line.direction or "out").strip().lower() == "in"
        if incoming:
            repaid += amount
        else:
            lent += amount
        balance = (balance + _signed(line)).quantize(Decimal("0.01"))
        data.append(
            [
                Paragraph(_esc(_when(line.occurred_on)), cell),
                Paragraph("In" if incoming else "Out", cell),
                Paragraph(_esc(line.notes or ""), cell),
                Paragraph("" if incoming else _rand(amount), cell_r),
                Paragraph(_rand(amount) if incoming else "", cell_r),
                Paragraph(_rand(balance), cell_r),
            ]
        )
    if len(data) == 1:
        data.append(
            [
                Paragraph("—", cell),
                Paragraph("—", cell),
                Paragraph("No loan lines yet.", cell),
                Paragraph("", cell),
                Paragraph("", cell),
                Paragraph(_rand(0), cell_r),
            ]
        )

    usable = A4[0] - 24 * mm
    table = Table(
        data,
        colWidths=fit_col_widths([28 * mm, 24 * mm, 58 * mm, 26 * mm, 26 * mm, 28 * mm], usable),
        repeatRows=1,
        splitByRow=1,
        splitInRow=0,
    )
    table.setStyle(
        TableStyle(
            [
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#f3f3f3")),
                ("TEXTCOLOR", (0, 0), (-1, -1), ink),
                ("ALIGN", (3, 0), (-1, -1), "RIGHT"),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("GRID", (0, 0), (-1, -1), 0.3, rule),
                ("LEFTPADDING", (0, 0), (-1, -1), 3),
                ("RIGHTPADDING", (0, 0), (-1, -1), 3),
                ("TOPPADDING", (0, 0), (-1, -1), 3),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
                ("BACKGROUND", (0, 1), (-1, -1), colors.white),
            ]
        )
    )
    story.append(table)
    story.append(Spacer(1, 4 * mm))
    outstanding = (lent - repaid).quantize(Decimal("0.01"))
    totals = Table(
        [
            [Paragraph("Lent", strong), Paragraph(_rand(lent), strong_r)],
            [Paragraph("Repaid", strong), Paragraph(_rand(repaid), strong_r)],
            [Paragraph("Outstanding", strong), Paragraph(_rand(outstanding), strong_r)],
        ],
        colWidths=[40 * mm, 36 * mm],
        hAlign="RIGHT",
    )
    totals.setStyle(
        TableStyle(
            [
                ("ALIGN", (1, 0), (1, -1), "RIGHT"),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LINEABOVE", (0, -1), (-1, -1), 0.6, ink),
                ("TOPPADDING", (0, 0), (-1, -1), 2),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
                ("BACKGROUND", (0, 0), (-1, -1), colors.white),
            ]
        )
    )
    story.append(totals)
    doc.build(story)
    return buf.getvalue()
