"""Work Flow report PDFs. By project is a landscape sheet that can grow wider."""

from __future__ import annotations

import io
from decimal import Decimal

from reportlab.lib import colors
from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import CondPageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.modules.practice.schemas import WorkflowReportOut
from app.services.letterhead import PdfLetterhead
from app.services.money import to_decimal
from app.services.pdf_report import _letterhead_flowables

INK = colors.HexColor("#1a1a1a")
META = colors.HexColor("#333333")
RULE = colors.HexColor("#bdbdbd")
LOSS = colors.HexColor("#dc2626")
_LANDSCAPE = landscape(A4)
_MARGIN_X = 10 * mm
_MARGIN_Y = 10 * mm
_NAME_W = 42 * mm
_MIN_AMOUNT_W = 26 * mm


def _esc(value: object) -> str:
    return str(value or "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def _invoice_pay_word(row) -> str:
    """Screen labels for an invoice. Other report lines keep their stored status."""
    if getattr(row, "kind", None) != "invoice":
        return ""
    status = (getattr(row, "status", None) or "").strip()
    if status == "void":
        return "Cancelled"
    paid = to_decimal(getattr(row, "amount_paid", 0) or 0)
    balance = to_decimal(getattr(row, "balance", 0) or 0)
    if paid > Decimal("0.004") and balance > Decimal("0.004"):
        return "Partial Paid"
    if status == "paid" or (paid > Decimal("0.004") and balance <= Decimal("0.004")):
        return "Paid"
    return "Unpaid"


def _money(value, currency: str, *, blank_zero: bool = False) -> str:
    n = to_decimal(value or 0)
    if blank_zero and n == 0:
        return "—"
    sign = "-" if n < 0 else ""
    return f"{sign}{currency} {abs(n):,.2f}"


def _styles(size: float = 8):
    base = ParagraphStyle("wfBase", fontName="Helvetica", fontSize=size, leading=size + 2, textColor=INK)
    return {
        "title": ParagraphStyle("wfTitle", fontName="Helvetica-Bold", fontSize=14, leading=17, textColor=INK),
        "meta": ParagraphStyle("wfMeta", fontName="Helvetica", fontSize=9, leading=12, textColor=META),
        "head": ParagraphStyle(
            "wfHead", fontName="Helvetica-Bold", fontSize=size, leading=size + 2, textColor=INK, alignment=TA_RIGHT
        ),
        "head_l": ParagraphStyle("wfHeadL", fontName="Helvetica-Bold", fontSize=size, leading=size + 2, textColor=INK),
        "cell": base,
        "cell_r": ParagraphStyle("wfCellR", parent=base, alignment=TA_RIGHT),
        "strong": ParagraphStyle("wfStrong", parent=base, fontName="Helvetica-Bold"),
        "strong_r": ParagraphStyle(
            "wfStrongR", parent=base, fontName="Helvetica-Bold", alignment=TA_RIGHT
        ),
        "loss_r": ParagraphStyle(
            "wfLossR",
            parent=base,
            fontName="Helvetica-Bold",
            alignment=TA_RIGHT,
            textColor=LOSS,
        ),
        "section": ParagraphStyle(
            "wfSection", fontName="Helvetica-Bold", fontSize=size, leading=size + 2, textColor=INK
        ),
    }


def project_sheet_size(column_count: int) -> tuple[float, float, list[float]]:
    """Landscape A4, widened when the project columns need more than one sheet width.

    column_count is the number of amount columns, including Total.
    """
    page_w, page_h = _LANDSCAPE
    usable = page_w - 2 * _MARGIN_X
    count = max(int(column_count), 1)
    needed = _NAME_W + count * _MIN_AMOUNT_W
    if needed <= usable:
        amount_w = (usable - _NAME_W) / count
        return page_w, page_h, [_NAME_W] + [amount_w] * count
    page_w = 2 * _MARGIN_X + needed
    return page_w, page_h, [_NAME_W] + [_MIN_AMOUNT_W] * count


def _doc(buf: io.BytesIO, pagesize: tuple[float, float], title: str) -> SimpleDocTemplate:
    return SimpleDocTemplate(
        buf,
        pagesize=pagesize,
        leftMargin=_MARGIN_X,
        rightMargin=_MARGIN_X,
        topMargin=_MARGIN_Y,
        bottomMargin=12 * mm,
        title=title,
    )


def _heading(story: list, title: str, meta: str, styles: dict) -> None:
    story.append(Paragraph(_esc(title), styles["title"]))
    story.append(Spacer(1, 1.5 * mm))
    story.append(Paragraph(_esc(meta), styles["meta"]))
    story.append(Spacer(1, 4 * mm))


def _apply_letterhead(story: list, pagesize: tuple[float, float], letterhead: PdfLetterhead | None) -> None:
    if not letterhead:
        return
    story.extend(_letterhead_flowables(letterhead, pagesize[0] - 2 * _MARGIN_X))


def _meta_line(company: str | None, letterhead: PdfLetterhead | None, *parts: str | None) -> str:
    bits: list[str] = []
    if company and letterhead is None:
        bits.append(company)
    bits.extend(part for part in parts if part)
    return " · ".join(bits)


def _table(
    data: list[list],
    widths: list[float],
    spans: list[tuple[int, int]] | None = None,
    loss_cells: list[tuple[int, int]] | None = None,
) -> Table:
    style = [
        ("BACKGROUND", (0, 0), (-1, -1), colors.white),
        ("TEXTCOLOR", (0, 0), (-1, -1), INK),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTNAME", (0, 1), (-1, -1), "Helvetica"),
        ("FONTSIZE", (0, 0), (-1, -1), 8),
        ("ALIGN", (1, 0), (-1, -1), "RIGHT"),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 3),
        ("RIGHTPADDING", (0, 0), (-1, -1), 3),
        ("TOPPADDING", (0, 0), (-1, -1), 3),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ("LINEBELOW", (0, 0), (-1, 0), 0.6, INK),
        ("LINEBELOW", (0, 1), (-1, -1), 0.3, RULE),
        ("BOX", (0, 0), (-1, -1), 0.4, RULE),
    ]
    for row, last in spans or []:
        style.append(("SPAN", (0, row), (last, row)))
        style.append(("FONTNAME", (0, row), (-1, row), "Helvetica-Bold"))
        style.append(("ALIGN", (0, row), (-1, row), "LEFT"))
        style.append(("LINEABOVE", (0, row), (-1, row), 0.4, INK))
    for col, row in loss_cells or []:
        style.append(("TEXTCOLOR", (col, row), (col, row), LOSS))
    table = Table(data, colWidths=widths, repeatRows=1, splitByRow=1, splitInRow=0)
    table.setStyle(TableStyle(style))
    return table


def _line_table(rows, currency: str, styles: dict) -> Table | None:
    if not rows:
        return None
    usable = A4[0] - 2 * _MARGIN_X
    widths = [usable * p for p in (0.14, 0.34, 0.18, 0.18, 0.16)]
    data = [[
        Paragraph("Date", styles["head_l"]),
        Paragraph("Ref / title", styles["head_l"]),
        Paragraph("Client", styles["head_l"]),
        Paragraph("Project", styles["head_l"]),
        Paragraph("Amount", styles["head"]),
    ]]
    for row in rows:
        title = row.number or row.title
        if row.number and row.title:
            title = f"{row.number} · {row.title}"
        pay_word = _invoice_pay_word(row)
        if pay_word:
            title = f"{title} · {pay_word}"
        elif row.status:
            title = f"{title} · {row.status}"
        data.append([
            Paragraph(_esc(row.occurred_on.isoformat() if row.occurred_on else "—"), styles["cell"]),
            Paragraph(_esc(title), styles["cell"]),
            Paragraph(_esc(row.client_name or "—"), styles["cell"]),
            Paragraph(_esc(row.project_name or "—"), styles["cell"]),
            Paragraph(_esc(_money(row.amount, currency)), styles["cell_r"]),
        ])
    return _table(data, widths)


def _workflow_pdf(
    report: WorkflowReportOut, company: str | None, letterhead: PdfLetterhead | None = None
) -> bytes:
    styles = _styles()
    buf = io.BytesIO()
    title = f"Work Flow · {report.primary_label}"
    doc = _doc(buf, A4, title)
    story: list = []
    _apply_letterhead(story, A4, letterhead)
    meta = _meta_line(company, letterhead, report.primary_label, report.currency)
    _heading(story, "Work Flow reports", meta, styles)
    totals = [
        ("Quotes", report.totals.quotes),
        ("Invoices", report.totals.invoices),
        ("Payments received", report.totals.payments),
        ("Expenses", report.totals.expenses),
        ("Salaries", report.totals.wages),
    ]
    usable = A4[0] - 2 * _MARGIN_X
    story.append(_table(
        [[Paragraph(_esc(label), styles["head_l"]), Paragraph(_esc(_money(amount, report.currency)), styles["cell_r"])] for label, amount in totals],
        [usable * 0.7, usable * 0.3],
    ))
    for label, rows in (
        ("Quotes", report.quotes),
        ("Invoices", report.invoices),
        ("Payments received", report.payments),
        ("Expenses", report.expenses),
        ("Salaries", report.wages),
    ):
        story.append(CondPageBreak(32 * mm))
        story.append(Paragraph(_esc(f"{label} · {len(rows)}"), styles["section"]))
        story.append(Spacer(1, 1.5 * mm))
        table = _line_table(rows, report.currency, styles)
        if table is None:
            story.append(Paragraph("None in this year.", styles["meta"]))
        else:
            story.append(table)
    doc.build(story)
    return buf.getvalue()


def _ledgers_pdf(
    report: WorkflowReportOut, company: str | None, letterhead: PdfLetterhead | None = None
) -> bytes:
    styles = _styles()
    buf = io.BytesIO()
    title = f"Ledgers · {report.primary_label}"
    doc = _doc(buf, A4, title)
    story: list = []
    _apply_letterhead(story, A4, letterhead)
    meta = _meta_line(company, letterhead, report.primary_label, report.currency)
    _heading(story, "Work Flow ledgers", meta, styles)
    usable = A4[0] - 2 * _MARGIN_X
    widths = [usable * 0.6, usable * 0.15, usable * 0.25]

    def block(label: str, kind: str) -> None:
        rows = [row for row in report.ledgers if (row.type == "income") == (kind == "income")]
        story.append(CondPageBreak(32 * mm))
        story.append(Paragraph(_esc(label), styles["section"]))
        story.append(Spacer(1, 1.5 * mm))
        if not rows:
            story.append(Paragraph("None.", styles["meta"]))
            story.append(Spacer(1, 4 * mm))
            return
        data = [[
            Paragraph("Ledger", styles["head_l"]),
            Paragraph("Entries", styles["head"]),
            Paragraph("Captured", styles["head"]),
        ]]
        total = Decimal("0")
        for row in rows:
            total += to_decimal(row.amount)
            name = row.name + (" · archived" if row.is_archived else "")
            data.append([
                Paragraph(_esc(name), styles["cell"]),
                Paragraph(str(row.count), styles["cell_r"]),
                Paragraph(_esc(_money(row.amount, report.currency)), styles["cell_r"]),
            ])
        data.append([
            Paragraph("Total", styles["strong"]),
            Paragraph("", styles["cell"]),
            Paragraph(_esc(_money(total, report.currency)), styles["strong_r"]),
        ])
        story.append(_table(data, widths))
        story.append(Spacer(1, 5 * mm))

    block("Income", "income")
    block("Expenses", "expense")
    doc.build(story)
    return buf.getvalue()


def _matrix_pdf(
    report: WorkflowReportOut,
    company: str | None,
    *,
    title: str,
    meta: str,
    headers: list[str],
    pagesize: tuple[float, float],
    widths: list[float],
    income_rows,
    expense_rows,
    income_totals,
    expense_totals,
    net_totals,
    total_income,
    total_expenses,
    total_net,
    letterhead: PdfLetterhead | None = None,
    mark_negative_net: bool = False,
) -> bytes:
    styles = _styles(7 if widths and widths[-1] <= _MIN_AMOUNT_W + 0.5 else 8)
    buf = io.BytesIO()
    doc = _doc(buf, pagesize, title)
    story: list = []
    _apply_letterhead(story, pagesize, letterhead)
    _heading(story, title, _meta_line(company, letterhead, meta, report.currency), styles)
    currency = report.currency
    head = [Paragraph("Ledger", styles["head_l"])] + [Paragraph(_esc(name), styles["head"]) for name in headers]
    data = [head]
    spans: list[tuple[int, int]] = []
    last = len(headers)

    def add_section(label: str) -> None:
        spans.append((len(data), last))
        data.append([Paragraph(_esc(label), styles["section"])] + [""] * last)

    def add_rows(rows, totals, total, label: str) -> None:
        for row in rows:
            data.append(
                [Paragraph(_esc(row.ledger_name), styles["cell"])]
                + [Paragraph(_esc(_money(amount, currency, blank_zero=True)), styles["cell_r"]) for amount in row.amounts]
                + [Paragraph(_esc(_money(row.total, currency)), styles["strong_r"])]
            )
        data.append(
            [Paragraph(_esc(label), styles["strong"])]
            + [Paragraph(_esc(_money(amount, currency)), styles["strong_r"]) for amount in totals]
            + [Paragraph(_esc(_money(total, currency)), styles["strong_r"])]
        )

    add_section("Income")
    add_rows(income_rows, income_totals, total_income, "Total income")
    add_section("Expenses")
    add_rows(expense_rows, expense_totals, total_expenses, "Total expenses")
    net_row = len(data)
    net_amounts = list(net_totals) + [total_net]
    loss_cells: list[tuple[int, int]] = []
    net_cells = [Paragraph("Net", styles["strong"])]
    for col, amount in enumerate(net_amounts, start=1):
        loss = mark_negative_net and to_decimal(amount or 0) < 0
        if loss:
            loss_cells.append((col, net_row))
        net_cells.append(
            Paragraph(_esc(_money(amount, currency)), styles["loss_r"] if loss else styles["strong_r"])
        )
    data.append(net_cells)
    story.append(_table(data, widths, spans, loss_cells))
    doc.build(story)
    return buf.getvalue()


def _projects_pdf(
    report: WorkflowReportOut, company: str | None, letterhead: PdfLetterhead | None = None
) -> bytes:
    matrix = report.project_pl
    headers = [col.name for col in matrix.projects] + ["Total"]
    page_w, page_h, widths = project_sheet_size(len(headers))
    return _matrix_pdf(
        report,
        company,
        title=f"By project · {report.calendar_label or report.calendar_year}",
        meta=report.calendar_label or str(report.calendar_year),
        headers=headers,
        pagesize=(page_w, page_h),
        widths=widths,
        letterhead=letterhead,
        income_rows=matrix.income_rows,
        expense_rows=matrix.expense_rows,
        income_totals=matrix.income_totals,
        expense_totals=matrix.expense_totals,
        net_totals=matrix.net_totals,
        total_income=matrix.total_income,
        total_expenses=matrix.total_expenses,
        total_net=matrix.total_net,
    )


def _pl_pdf(
    report: WorkflowReportOut, company: str | None, letterhead: PdfLetterhead | None = None
) -> bytes:
    matrix = report.month_pl
    headers = [col.month_name for col in matrix.months] + ["Total"]
    page_w, page_h = _LANDSCAPE
    usable = page_w - 2 * _MARGIN_X
    count = max(len(headers), 1)
    amount_w = (usable - _NAME_W) / count
    widths = [_NAME_W] + [amount_w] * count
    return _matrix_pdf(
        report,
        company,
        title=f"Profit and loss · {report.primary_label}",
        meta=report.primary_label,
        headers=headers,
        pagesize=_LANDSCAPE,
        widths=widths,
        income_rows=matrix.income_rows,
        expense_rows=matrix.expense_rows,
        income_totals=matrix.month_income_totals,
        expense_totals=matrix.month_expense_totals,
        net_totals=matrix.month_net_totals,
        total_income=matrix.total_income,
        total_expenses=matrix.total_expenses,
        total_net=matrix.net_result,
        letterhead=letterhead,
        mark_negative_net=True,
    )


def _suppliers_pdf(
    report: WorkflowReportOut, company: str | None, letterhead: PdfLetterhead | None = None
) -> bytes:
    matrix = report.supplier_spend
    headers = [col.month_name for col in matrix.months] + ["Total"]
    page_w, page_h = _LANDSCAPE
    usable = page_w - 2 * _MARGIN_X
    count = max(len(headers), 1)
    amount_w = (usable - _NAME_W) / count
    widths = [_NAME_W] + [amount_w] * count
    styles = _styles(7 if amount_w <= _MIN_AMOUNT_W + 0.5 else 8)
    buf = io.BytesIO()
    title = f"By vendor · {report.primary_label}"
    doc = _doc(buf, _LANDSCAPE, title)
    story: list = []
    _apply_letterhead(story, _LANDSCAPE, letterhead)
    _heading(story, title, _meta_line(company, letterhead, report.primary_label, report.currency), styles)
    currency = report.currency
    head = [Paragraph("Vendor", styles["head_l"])] + [
        Paragraph(_esc(name), styles["head"]) for name in headers
    ]
    data = [head]
    if not matrix.rows:
        spans = [(1, len(headers))]
        data.append([Paragraph("No vendor spend in this year.", styles["cell"])] + [""] * len(headers))
    else:
        spans = []
        for row in matrix.rows:
            data.append(
                [Paragraph(_esc(row.supplier_name), styles["cell"])]
                + [
                    Paragraph(_esc(_money(amount, currency, blank_zero=True)), styles["cell_r"])
                    for amount in row.amounts
                ]
                + [Paragraph(_esc(_money(row.total, currency)), styles["strong_r"])]
            )
    data.append(
        [Paragraph("Total", styles["strong"])]
        + [Paragraph(_esc(_money(amount, currency)), styles["strong_r"]) for amount in matrix.month_totals]
        + [Paragraph(_esc(_money(matrix.total, currency)), styles["strong_r"])]
    )
    story.append(_table(data, widths, spans))
    doc.build(story)
    return buf.getvalue()


def workflow_report_pdf(
    report: WorkflowReportOut,
    view: str,
    company: str | None = None,
    letterhead: PdfLetterhead | None = None,
) -> bytes:
    if view == "projects":
        return _projects_pdf(report, company, letterhead)
    if view == "pl":
        return _pl_pdf(report, company, letterhead)
    if view == "suppliers":
        return _suppliers_pdf(report, company, letterhead)
    if view == "ledgers":
        return _ledgers_pdf(report, company, letterhead)
    if view == "workflow":
        return _workflow_pdf(report, company, letterhead)
    raise ValueError(view)
