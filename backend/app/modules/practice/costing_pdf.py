"""Printable project costing sheet. One block per group, then the sheet totals."""

from __future__ import annotations

import io
from decimal import Decimal

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import CondPageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.modules.practice.costing_math import is_pinned_type, line_list_label
from app.modules.practice.schemas import CostingSheetOut
from app.services.money import to_decimal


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


def _pct(value: Decimal | float | int | None) -> str:
    n = to_decimal(value or 0)
    text = f"{n:,.2f}".rstrip("0").rstrip(".")
    return f"{text}%"


def costing_pdf_bytes(sheet: CostingSheetOut, *, company: str | None = None) -> bytes:
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=12 * mm,
        rightMargin=12 * mm,
        topMargin=12 * mm,
        bottomMargin=14 * mm,
        title=f"{sheet.number} {sheet.title}",
    )
    ink = colors.HexColor("#1a1a1a")
    rule = colors.HexColor("#bdbdbd")
    title = ParagraphStyle("costTitle", fontName="Helvetica-Bold", fontSize=14, leading=17, textColor=ink)
    meta = ParagraphStyle("costMeta", fontName="Helvetica", fontSize=9, leading=12, textColor=colors.HexColor("#333333"))
    head = ParagraphStyle("costHead", fontName="Helvetica-Bold", fontSize=8, leading=10, textColor=ink)
    cell = ParagraphStyle("costCell", fontName="Helvetica", fontSize=8, leading=10, textColor=ink)
    cell_r = ParagraphStyle("costCellR", parent=cell, alignment=2)
    group = ParagraphStyle("costGroup", fontName="Helvetica-Bold", fontSize=9, leading=12, textColor=ink)
    group_r = ParagraphStyle("costGroupR", parent=group, alignment=2)
    story = []
    story.append(Paragraph("PROJECT COSTING SHEET", title))
    story.append(Spacer(1, 2 * mm))
    bits = [sheet.number, sheet.title]
    if company:
        bits.append(company)
    story.append(Paragraph(_esc(" · ".join(b for b in bits if b)), meta))
    where = " · ".join(
        p
        for p in (
            sheet.project_name,
            sheet.client_name,
            sheet.occurred_on.isoformat() if sheet.occurred_on else None,
        )
        if p
    )
    if where:
        story.append(Paragraph(_esc(where), meta))
    if sheet.notes:
        story.append(Spacer(1, 2 * mm))
        story.append(Paragraph(_esc(sheet.notes).replace("\n", "<br/>"), meta))
    story.append(Spacer(1, 4 * mm))

    order: list[str] = []
    by_label: dict[str, list] = {}
    for line in sheet.lines:
        label = line_list_label(line.auto_group, line.line_type, line.group_label)
        if label not in by_label:
            order.append(label)
            by_label[label] = []
        by_label[label].append(line)
    blocks: list[tuple[str, list]] = [(label, by_label[label]) for label in order] or [("", [])]

    widths = [22 * mm, 62 * mm, 14 * mm, 22 * mm, 16 * mm, 24 * mm, 24 * mm]
    header = ["Type", "Description", "Qty", "Rate", "Markup", "Total", "Profit"]

    for label, lines in blocks:
        story.append(CondPageBreak(28 * mm))
        data = [[Paragraph(_esc(h), head) for h in header]]
        for line in lines:
            data.append(
                [
                    Paragraph(_esc(line.line_type), cell),
                    Paragraph(_esc(line.description).replace("\n", "<br/>"), cell),
                    Paragraph(_esc(f"{to_decimal(line.quantity):,.2f}".rstrip("0").rstrip(".") or "0"), cell_r),
                    Paragraph(_esc(_rand(line.rate)), cell_r),
                    Paragraph(_esc(_pct(line.markup_percent)), cell_r),
                    Paragraph(_esc(_rand(line.total)), cell_r),
                    Paragraph("" if is_pinned_type(line.line_type) else _esc(_rand(line.profit)), cell_r),
                ]
            )
        if len(data) == 1:
            data.append([Paragraph("No lines", cell), "", "", "", "", "", ""])
        table = Table(data, colWidths=widths, repeatRows=1, splitByRow=1, splitInRow=0)
        table.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, -1), colors.white),
                    ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                    ("GRID", (0, 0), (-1, -1), 0.3, rule),
                    ("LINEBELOW", (0, 0), (-1, 0), 0.8, ink),
                    ("VALIGN", (0, 0), (-1, 0), "MIDDLE"),
                    ("VALIGN", (0, 1), (-1, -1), "TOP"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 3),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 3),
                    ("TOPPADDING", (0, 0), (-1, -1), 3),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
                ]
            )
        )
        if label:
            grp = next((g for g in sheet.groups if (g.label or "") == label or (label == "Not grouped" and not g.label)), None)
            banner = Table(
                [[
                    Paragraph(_esc(label), group),
                    Paragraph(_esc(f"Total {_rand(grp.total if grp else 0)}"), group_r),
                    Paragraph(
                        "" if is_pinned_type(label) else _esc(f"Profit {_rand(grp.profit if grp else 0)}"),
                        group_r,
                    ),
                ]],
                colWidths=[92 * mm, 46 * mm, 46 * mm],
            )
            banner.setStyle(
                TableStyle(
                    [
                        ("BACKGROUND", (0, 0), (-1, -1), colors.white),
                        ("BOX", (0, 0), (-1, -1), 0.6, ink),
                        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                        ("LEFTPADDING", (0, 0), (-1, -1), 4),
                        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                        ("TOPPADDING", (0, 0), (-1, -1), 4),
                        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                    ]
                )
            )
            story.append(banner)
        story.append(table)
        story.append(Spacer(1, 4 * mm))

    grand_style = ParagraphStyle("costGrand", fontName="Helvetica-Bold", fontSize=9, leading=12, textColor=ink)
    grand_r = ParagraphStyle("costGrandR", parent=grand_style, alignment=2)
    grand = Table(
        [[
            Paragraph("Sheet total", grand_style),
            Paragraph(_esc(f"Total {_rand(sheet.total)}"), grand_r),
            Paragraph(_esc(f"Profit {_rand(sheet.profit)}"), grand_r),
        ]],
        colWidths=[92 * mm, 46 * mm, 46 * mm],
    )
    grand.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), colors.white),
                ("BOX", (0, 0), (-1, -1), 1, ink),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING", (0, 0), (-1, -1), 4),
                ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    story.append(grand)
    story.append(Spacer(1, 3 * mm))
    story.append(
        Paragraph(
            "Total = quantity × rate × (1 + markup). Profit = total − quantity × rate. Labour and Traveling have a total and no profit. This sheet is working paper and is not an invoice.",
            meta,
        )
    )
    doc.build(story)
    return buf.getvalue()
