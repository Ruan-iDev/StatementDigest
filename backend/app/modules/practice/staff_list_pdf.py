"""Staff refund and wage lists from the first line through today.

A page ends on a whole row. The next page repeats the column headings and
starts from the running total, so a line is never cut in half.
"""

from __future__ import annotations

import io
from datetime import date
from decimal import Decimal

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas as pdfcanvas
from reportlab.platypus import (
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from app.modules.practice.schemas import StaffRefundOut, WageOut
from app.services.letterhead import PdfLetterhead
from app.services.money import to_decimal
from app.services.pdf_report import _letterhead_flowables, fit_col_widths

_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")

_LEFT = 12 * mm
_RIGHT = 12 * mm
_TOP = 12 * mm
_BOTTOM = 16 * mm
_SAFETY = 8 * mm
_PAID = colors.HexColor("#047857")
_UNPAID = colors.HexColor("#0369A1")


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


def _money(value: Decimal | float | int | None) -> Decimal:
    return to_decimal(value or 0).quantize(Decimal("0.01"))


def _when(value: date | None) -> str:
    if not value:
        return "—"
    return f"{value.day} {_MONTHS[value.month - 1]} {value.year}"


def _days(value: Decimal | float | int | None) -> str:
    n = to_decimal(value or 0)
    if n == n.to_integral():
        return str(int(n))
    return f"{n:.2f}".rstrip("0").rstrip(".")


def _period_line(dates: list[date | None], today: date) -> str:
    dated = [day for day in dates if day]
    start = _when(min(dated)) if dated else "day one"
    return f"From {start} to {_when(today)}"


def _kind_word(source: str) -> str:
    if source == "wage":
        return "Wages"
    if source == "travel":
        return "Travel"
    return "Expense"


def _wage_detail(row: WageOut) -> str:
    parts: list[str] = []
    if row.kind == "commission":
        parts.append((row.override_reason or "").strip() or "Commission")
    elif row.kind == "absence":
        day_bit = f"{_days(row.days)} days" if row.days is not None else "Absent"
        reason = (row.override_reason or "").strip()
        parts.append(" · ".join(bit for bit in (day_bit, reason) if bit))
    else:
        if row.days is not None:
            rate = f" × {_rand(row.rate_amount)}/day" if row.rate_amount is not None else ""
            parts.append(f"{_days(row.days)} days{rate}")
        note = (row.notes or "").strip()
        if note:
            parts.append(note)
        adds = [item.description.strip() for item in (row.additions or []) if (item.description or "").strip()]
        if adds:
            parts.append("plus " + ", ".join(adds))
        deducts = [
            item.description.strip() for item in (row.deductions or []) if (item.description or "").strip()
        ]
        if deducts:
            parts.append("less " + ", ".join(deducts))
    if row.ledger_name:
        parts.append(f"ledger {row.ledger_name}")
    if row.is_refund:
        if row.refund_paid:
            paid_on = f" {_when(row.refund_paid_on)}" if row.refund_paid_on else ""
            parts.append(f"Refund paid{paid_on}")
        else:
            parts.append("Refund unpaid")
    return " · ".join(part for part in parts if part) or "Wages"


class _NumberedCanvas(pdfcanvas.Canvas):
    """Draw 'Page n of m' after every page is known."""

    def __init__(self, *args, footer_left: str = "", **kwargs):
        pdfcanvas.Canvas.__init__(self, *args, **kwargs)
        self._saved_page_states: list[dict] = []
        self._footer_left = footer_left

    def showPage(self):
        self._saved_page_states.append(dict(self.__dict__))
        self._startPage()

    def save(self):
        page_count = len(self._saved_page_states)
        for state in self._saved_page_states:
            self.__dict__.update(state)
            self._draw_footer(page_count)
            pdfcanvas.Canvas.showPage(self)
        pdfcanvas.Canvas.save(self)

    def _draw_footer(self, page_count: int):
        self.setFillColor(colors.HexColor("#333333"))
        self.setFont("Helvetica", 8)
        self.drawString(_LEFT, 8 * mm, self._footer_left[:80])
        self.drawRightString(A4[0] - _RIGHT, 8 * mm, f"Page {self._pageNumber} of {page_count}")


def _styles() -> dict[str, ParagraphStyle]:
    ink = colors.HexColor("#1a1a1a")
    muted = colors.HexColor("#333333")
    title = ParagraphStyle("listTitle", fontName="Helvetica-Bold", fontSize=14, leading=17, textColor=ink)
    meta = ParagraphStyle("listMeta", fontName="Helvetica", fontSize=9, leading=12, textColor=muted)
    head = ParagraphStyle("listHead", fontName="Helvetica-Bold", fontSize=8, leading=10, textColor=ink)
    cell = ParagraphStyle("listCell", fontName="Helvetica", fontSize=8, leading=10, textColor=ink)
    cell_r = ParagraphStyle("listCellR", parent=cell, alignment=2)
    strong = ParagraphStyle("listStrong", fontName="Helvetica-Bold", fontSize=8, leading=10, textColor=ink)
    strong_r = ParagraphStyle("listStrongR", parent=strong, alignment=2)
    paid = ParagraphStyle("listPaid", parent=strong, textColor=_PAID, alignment=1)
    unpaid = ParagraphStyle("listUnpaid", parent=strong, textColor=_UNPAID, alignment=1)
    total = ParagraphStyle("listTotal", fontName="Helvetica-Bold", fontSize=9, leading=12, textColor=ink)
    total_r = ParagraphStyle("listTotalR", parent=total, alignment=2)
    return {
        "title": title,
        "meta": meta,
        "head": head,
        "cell": cell,
        "cell_r": cell_r,
        "strong": strong,
        "strong_r": strong_r,
        "paid": paid,
        "unpaid": unpaid,
        "total": total,
        "total_r": total_r,
    }


def _block_height(flowables: list, width: float) -> float:
    height = 0.0
    for flowable in flowables:
        _width, item_height = flowable.wrap(width, 5000)
        height += item_height
    return height


def _carry_row(label: str, amount: Decimal, columns: int, styles: dict) -> list:
    row = [Paragraph(_esc(label), styles["strong"])]
    row.extend([""] * (columns - 2))
    row.append(Paragraph(_rand(amount), styles["strong_r"]))
    return row


def _table(data: list, col_widths: list[float], carry_rows: list[int]) -> Table:
    table = Table(
        data,
        colWidths=col_widths,
        repeatRows=1,
        splitByRow=1,
        splitInRow=0,
    )
    ink = colors.HexColor("#1a1a1a")
    rule = colors.HexColor("#bdbdbd")
    commands = [
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#f3f3f3")),
        ("TEXTCOLOR", (0, 0), (-1, -1), ink),
        ("ALIGN", (-1, 0), (-1, -1), "RIGHT"),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("GRID", (0, 0), (-1, -1), 0.3, rule),
        ("LEFTPADDING", (0, 0), (-1, -1), 3),
        ("RIGHTPADDING", (0, 0), (-1, -1), 3),
        ("TOPPADDING", (0, 0), (-1, -1), 3),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ("BACKGROUND", (0, 1), (-1, -1), colors.white),
    ]
    for index in carry_rows:
        commands.extend(
            [
                ("SPAN", (0, index), (-2, index)),
                ("BACKGROUND", (0, index), (-1, index), colors.HexColor("#f4f4f4")),
                ("VALIGN", (0, index), (-1, index), "MIDDLE"),
                ("LINEABOVE", (0, index), (-1, index), 0.5, ink),
                ("TOPPADDING", (0, index), (-1, index), 4),
                ("BOTTOMPADDING", (0, index), (-1, index), 4),
            ]
        )
    table.setStyle(TableStyle(commands))
    return table


def _pack_pages(
    rows: list[tuple[list, Decimal]],
    *,
    header: list,
    col_widths: list[float],
    usable: float,
    first_budget: float,
    later_budget: float,
    totals_height: float,
    styles: dict,
) -> tuple[list[Table], bool]:
    """Split the list on row boundaries. Returns tables and whether totals need a new page."""
    pages: list[Table] = []
    index = 0
    running = Decimal("0.00")
    page_number = 0
    totals_on_new_page = False
    columns = len(header)
    while index < len(rows):
        budget = first_budget if page_number == 0 else later_budget
        brought = None if page_number == 0 else running
        chosen = 0
        chosen_table: Table | None = None
        forced_oversize = False
        while chosen < len(rows) - index:
            count = chosen + 1
            slice_rows = rows[index : index + count]
            slice_amount = sum((amount for _cells, amount in slice_rows), Decimal("0.00"))
            more = index + count < len(rows)
            data = [header]
            carry_rows: list[int] = []
            if brought is not None:
                data.append(_carry_row("Brought forward", brought, columns, styles))
                carry_rows.append(len(data) - 1)
            data.extend(cells for cells, _amount in slice_rows)
            if more:
                data.append(_carry_row("Carried forward", running + slice_amount, columns, styles))
                carry_rows.append(len(data) - 1)
            table = _table(data, col_widths, carry_rows)
            _width, height = table.wrap(usable, 10000)
            extra = 0.0 if more else totals_height
            fits = height + extra <= budget
            if fits or chosen == 0:
                chosen = count
                chosen_table = table
                forced_oversize = not fits
                if not fits:
                    break
            else:
                break
        if chosen_table is None:
            break
        pages.append(chosen_table)
        running += sum((amount for _cells, amount in rows[index : index + chosen]), Decimal("0.00"))
        index += chosen
        page_number += 1
        if forced_oversize and index >= len(rows):
            totals_on_new_page = True
    return pages, totals_on_new_page


def _build(
    *,
    doc_title: str,
    heading: str,
    staff_name: str,
    company: str | None,
    period: str,
    summary: str,
    empty_message: str,
    header: list,
    rows: list[tuple[list, Decimal]],
    col_widths: list[float],
    totals: Table,
    letterhead: PdfLetterhead | None,
    footer_left: str,
) -> bytes:
    styles = _styles()
    usable = A4[0] - _LEFT - _RIGHT
    frame_height = A4[1] - _TOP - _BOTTOM

    def intro_for(continued: bool) -> list:
        block: list = []
        if letterhead and not continued:
            block.extend(_letterhead_flowables(letterhead, usable))
        who = staff_name if letterhead or not company else " · ".join(part for part in (staff_name, company) if part)
        if continued:
            who = f"{who} · continued"
        block.extend(
            [
                Paragraph(_esc(heading), styles["title"]),
                Spacer(1, 1.5 * mm),
                Paragraph(_esc(who), styles["meta"]),
                Paragraph(_esc(period), styles["meta"]),
                Paragraph(_esc(summary), styles["meta"]),
                Spacer(1, 3 * mm),
            ]
        )
        return block

    first_budget = max(frame_height - _block_height(intro_for(False), usable) - _SAFETY, 50 * mm)
    later_budget = max(frame_height - _block_height(intro_for(True), usable) - _SAFETY, 50 * mm)
    _width, totals_height = totals.wrap(usable, 10000)
    totals_block = (4 * mm) + totals_height

    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=_LEFT,
        rightMargin=_RIGHT,
        topMargin=_TOP,
        bottomMargin=_BOTTOM,
        title=doc_title,
    )
    story: list = []
    if not rows:
        story.extend(intro_for(False))
        story.append(Paragraph(_esc(empty_message), styles["meta"]))
        story.append(Spacer(1, 4 * mm))
        story.append(totals)
    else:
        pages, totals_on_new_page = _pack_pages(
            rows,
            header=header,
            col_widths=col_widths,
            usable=usable,
            first_budget=first_budget,
            later_budget=later_budget,
            totals_height=totals_block,
            styles=styles,
        )
        for index, table in enumerate(pages):
            if index:
                story.append(PageBreak())
                story.extend(intro_for(True))
            else:
                story.extend(intro_for(False))
            story.append(table)
        if totals_on_new_page:
            story.append(PageBreak())
            story.extend(intro_for(True))
        story.append(Spacer(1, 4 * mm))
        story.append(totals)

    def canvas_for(*args, **kwargs):
        return _NumberedCanvas(*args, footer_left=footer_left, **kwargs)

    doc.build(story, canvasmaker=canvas_for)
    return buf.getvalue()


def _totals_table(pairs: list[tuple[str, str]], styles: dict) -> Table:
    data = [
        [Paragraph(_esc(label), styles["total"]), Paragraph(_esc(amount), styles["total_r"])]
        for label, amount in pairs
    ]
    table = Table(data, colWidths=[48 * mm, 36 * mm], hAlign="RIGHT")
    table.setStyle(
        TableStyle(
            [
                ("ALIGN", (1, 0), (1, -1), "RIGHT"),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LINEABOVE", (0, -1), (-1, -1), 0.6, colors.HexColor("#1a1a1a")),
                ("TOPPADDING", (0, 0), (-1, -1), 2),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
                ("LEFTPADDING", (0, 0), (-1, -1), 2),
                ("RIGHTPADDING", (0, 0), (-1, -1), 2),
                ("BACKGROUND", (0, 0), (-1, -1), colors.white),
            ]
        )
    )
    return table


def staff_refunds_pdf_bytes(
    *,
    staff_name: str,
    lines: list[StaffRefundOut],
    today: date,
    company: str | None = None,
    letterhead: PdfLetterhead | None = None,
) -> bytes:
    styles = _styles()
    ordered = sorted(lines, key=lambda row: (row.occurred_on or date.min, row.source, row.id))
    usable = A4[0] - _LEFT - _RIGHT
    col_widths = fit_col_widths(
        [26 * mm, 22 * mm, 38 * mm, 46 * mm, 26 * mm, 28 * mm],
        usable,
    )
    header = [
        Paragraph("Date", styles["head"]),
        Paragraph("Kind", styles["head"]),
        Paragraph("Project", styles["head"]),
        Paragraph("Description", styles["head"]),
        Paragraph("Status", styles["head"]),
        Paragraph("Amount", styles["head"]),
    ]
    rows: list[tuple[list, Decimal]] = []
    outstanding = Decimal("0.00")
    paid = Decimal("0.00")
    for row in ordered:
        amount = _money(row.amount)
        if row.refund_paid:
            paid += amount
            status = "Paid"
            if row.refund_paid_on:
                status = f"Paid<br/>{_esc(_when(row.refund_paid_on))}"
            status_cell = Paragraph(status, styles["paid"])
        else:
            outstanding += amount
            status_cell = Paragraph("Unpaid", styles["unpaid"])
        rows.append(
            (
                [
                    Paragraph(_esc(_when(row.occurred_on)), styles["cell"]),
                    Paragraph(_esc(_kind_word(row.source)), styles["cell"]),
                    Paragraph(_esc(row.project_name or "Project"), styles["cell"]),
                    Paragraph(_esc(row.label or _kind_word(row.source)), styles["cell"]),
                    status_cell,
                    Paragraph(_rand(amount), styles["cell_r"]),
                ],
                amount,
            )
        )
    count = len(ordered)
    summary = (
        f"{count} {'line' if count == 1 else 'lines'} · Outstanding {_rand(outstanding)} · Paid {_rand(paid)}"
    )
    totals = _totals_table(
        [
            ("Outstanding", _rand(outstanding)),
            ("Paid", _rand(paid)),
            ("Total", _rand(outstanding + paid)),
        ],
        styles,
    )
    person = (staff_name or "").strip() or "Staff"
    return _build(
        doc_title=f"Staff refunds · {person}",
        heading="STAFF REFUNDS",
        staff_name=person,
        company=company,
        period=_period_line([row.occurred_on for row in ordered], today),
        summary=summary,
        empty_message="No refunds yet.",
        header=header,
        rows=rows,
        col_widths=col_widths,
        totals=totals,
        letterhead=letterhead,
        footer_left=person,
    )


def staff_wages_pdf_bytes(
    *,
    staff_name: str,
    lines: list[WageOut],
    today: date,
    company: str | None = None,
    letterhead: PdfLetterhead | None = None,
) -> bytes:
    styles = _styles()
    ordered = sorted(lines, key=lambda row: (row.occurred_on or date.min, row.id))
    usable = A4[0] - _LEFT - _RIGHT
    col_widths = fit_col_widths([26 * mm, 46 * mm, 86 * mm, 28 * mm], usable)
    header = [
        Paragraph("Date", styles["head"]),
        Paragraph("Project", styles["head"]),
        Paragraph("Detail", styles["head"]),
        Paragraph("Amount", styles["head"]),
    ]
    rows: list[tuple[list, Decimal]] = []
    total = Decimal("0.00")
    for row in ordered:
        amount = _money(row.amount)
        total += amount
        rows.append(
            (
                [
                    Paragraph(_esc(_when(row.occurred_on)), styles["cell"]),
                    Paragraph(_esc(row.project_name or "Project"), styles["cell"]),
                    Paragraph(_esc(_wage_detail(row)), styles["cell"]),
                    Paragraph(_rand(amount), styles["cell_r"]),
                ],
                amount,
            )
        )
    count = len(ordered)
    summary = f"{count} {'payment' if count == 1 else 'payments'} · Total wages {_rand(total)}"
    totals = _totals_table(
        [
            ("Payments", str(count)),
            ("Total wages", _rand(total)),
        ],
        styles,
    )
    person = (staff_name or "").strip() or "Staff"
    return _build(
        doc_title=f"Staff wages · {person}",
        heading="STAFF WAGES",
        staff_name=person,
        company=company,
        period=_period_line([row.occurred_on for row in ordered], today),
        summary=summary,
        empty_message="No wages yet.",
        header=header,
        rows=rows,
        col_widths=col_widths,
        totals=totals,
        letterhead=letterhead,
        footer_left=person,
    )
