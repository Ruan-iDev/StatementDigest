"""Work Flow yearly totals — quotes, invoices, expenses, salaries. Isolated from core reports."""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal

from sqlalchemy.orm import Session

from app.models import UserProfile
from app.modules.practice.models import (
    DocumentKind,
    DocumentStatus,
    EntryType,
    PracticeDocument,
    PracticeEntry,
    PracticeExpense,
    PracticeLedger,
    PracticeProject,
    PracticeStaff,
    PracticeTravel,
    PracticeWage,
)
from app.modules.practice.schemas import (
    StatementTotals,
    WorkflowCalendarYear,
    WorkflowLedgerLine,
    WorkflowOverviewOut,
    WorkflowOverviewPoint,
    WorkflowMonthCol,
    WorkflowMonthLedgerRow,
    WorkflowMonthPLOut,
    WorkflowPLLine,
    WorkflowPLOut,
    WorkflowProjectCol,
    WorkflowProjectLedgerRow,
    WorkflowProjectPLOut,
    WorkflowReportLine,
    WorkflowReportOut,
    WorkflowYearOption,
)
from app.services.money import quantize_money, to_decimal
from app.services.reports import fy_bounds, fy_label, fy_month_keys, fy_start_year_for, profile_pref


def _as_date(value) -> date | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    return None


def _doc_date(row: PracticeDocument) -> date | None:
    return _as_date(row.issued_on) or _as_date(row.created_at)


def _expense_date(row: PracticeExpense) -> date | None:
    return _as_date(row.incurred_on) or _as_date(row.created_at)


def _wage_date(row: PracticeWage) -> date | None:
    return _as_date(row.occurred_on) or _as_date(row.created_at)


def build_workflow_overview(
    db: Session,
    profile: UserProfile,
    fy_start_year: int | None = None,
) -> WorkflowOverviewOut:
    fy_start_month = int(profile.fy_start_month or profile_pref(db, profile.id, "fy_start_month", "3"))
    currency = profile.currency or profile_pref(db, profile.id, "currency", "ZAR") or "ZAR"
    ref = date.today()
    current_fy = fy_start_year_for(ref, fy_start_month)
    primary_y = int(fy_start_year) if fy_start_year is not None else current_fy
    d_from, d_to = fy_bounds(date(primary_y, fy_start_month, 1), fy_start_month)
    month_keys = fy_month_keys(primary_y, fy_start_month)
    month_index = {(yy, mm): i for i, (yy, mm) in enumerate(month_keys)}

    quotes = [Decimal("0")] * 12
    invoices = [Decimal("0")] * 12
    expenses = [Decimal("0")] * 12
    wages = [Decimal("0")] * 12
    payments = [Decimal("0")] * 12

    docs = (
        db.query(PracticeDocument)
        .filter(
            PracticeDocument.user_profile_id == profile.id,
            PracticeDocument.is_archived.is_(False),
            PracticeDocument.status != DocumentStatus.VOID.value,
        )
        .all()
    )
    exp_rows = (
        db.query(PracticeExpense)
        .filter(
            PracticeExpense.user_profile_id == profile.id,
            PracticeExpense.is_archived.is_(False),
        )
        .all()
    )
    wage_rows = (
        db.query(PracticeWage)
        .filter(PracticeWage.user_profile_id == profile.id)
        .all()
    )
    pay_rows = (
        db.query(PracticeEntry)
        .filter(
            PracticeEntry.user_profile_id == profile.id,
            PracticeEntry.entry_type == EntryType.PAYMENT.value,
        )
        .all()
    )

    years: set[int] = {current_fy}

    def bucket(when: date | None, amount, target: list[Decimal] | None) -> None:
        if when is None:
            return
        years.add(fy_start_year_for(when, fy_start_month))
        if target is None:
            return
        if when < d_from or when > d_to:
            return
        idx = month_index.get((when.year, when.month))
        if idx is None:
            return
        target[idx] = quantize_money(target[idx] + to_decimal(amount or 0))

    for row in docs:
        when = _doc_date(row)
        if row.kind == DocumentKind.QUOTE.value:
            bucket(when, row.amount, quotes)
        elif row.kind == DocumentKind.INVOICE.value:
            bucket(when, row.amount, invoices)
        else:
            bucket(when, 0, None)

    for row in exp_rows:
        bucket(_expense_date(row), row.amount, expenses)

    for row in wage_rows:
        bucket(_wage_date(row), row.amount, wages)

    for row in pay_rows:
        bucket(_payment_date(row), row.amount, payments)

    months = [
        WorkflowOverviewPoint(
            month_index=i,
            month=f"{yy:04d}-{mm:02d}",
            month_name=date(yy, mm, 1).strftime("%b"),
            label=date(yy, mm, 1).strftime("%b %Y"),
            quotes=quantize_money(quotes[i]),
            invoices=quantize_money(invoices[i]),
            expenses=quantize_money(expenses[i]),
            wages=quantize_money(wages[i]),
            payments=quantize_money(payments[i]),
        )
        for i, (yy, mm) in enumerate(month_keys)
    ]

    options: list[WorkflowYearOption] = []
    for y in sorted(years, reverse=True):
        start, end = fy_bounds(date(y, fy_start_month, 1), fy_start_month)
        options.append(
            WorkflowYearOption(
                fy_start_year=y,
                label=fy_label(y, fy_start_month),
                date_from=start,
                date_to=end,
                is_current=y == current_fy,
                has_data=y == current_fy or y in years,
            )
        )

    return WorkflowOverviewOut(
        currency=currency,
        fy_start_month=fy_start_month,
        primary_fy_start_year=primary_y,
        primary_label=fy_label(primary_y, fy_start_month),
        available_years=options,
        months=months,
        months_count=12,
        totals=StatementTotals(
            quotes=quantize_money(sum(quotes, Decimal("0"))),
            invoices=quantize_money(sum(invoices, Decimal("0"))),
            expenses=quantize_money(sum(expenses, Decimal("0"))),
            wages=quantize_money(sum(wages, Decimal("0"))),
            payments=quantize_money(sum(payments, Decimal("0"))),
            net=quantize_money(
                sum(invoices, Decimal("0")) - sum(expenses, Decimal("0")) - sum(wages, Decimal("0"))
            ),
        ),
    )


def _payment_date(row: PracticeEntry) -> date | None:
    return _as_date(getattr(row, "occurred_on", None)) or _as_date(row.created_at)


def _sort_lines(rows: list[WorkflowReportLine]) -> list[WorkflowReportLine]:
    return sorted(rows, key=lambda r: (r.occurred_on or date.min, r.id), reverse=True)


def assemble_workflow_ledgers(
    ledger_rows: list,
    income_bucket: dict[int | None, list],
    expense_bucket: dict[int | None, list],
) -> list[WorkflowLedgerLine]:
    """Every Work Flow ledger for the year, including zeros. Archived rows stay only if they moved."""
    known: set[int] = set()
    lines: list[WorkflowLedgerLine] = []
    for row in ledger_rows:
        kind = "income" if getattr(row, "type", "") == "income" else "expense"
        bucket = income_bucket if kind == "income" else expense_bucket
        amt, count = bucket.get(row.id, (Decimal("0"), 0))
        archived = bool(getattr(row, "is_archived", False))
        if archived and amt == 0 and int(count) == 0:
            continue
        known.add(row.id)
        lines.append(
            WorkflowLedgerLine(
                ledger_id=row.id,
                name=row.name,
                type=kind,
                amount=quantize_money(amt),
                count=int(count),
                is_archived=archived,
            )
        )

    def _extra(kind: str, bucket: dict[int | None, list]) -> None:
        for lid, (amt, count) in bucket.items():
            if lid in known:
                continue
            if amt == 0 and int(count) == 0:
                continue
            lines.append(
                WorkflowLedgerLine(
                    ledger_id=lid,
                    name="Unassigned" if lid is None else "Removed ledger",
                    type=kind,
                    amount=quantize_money(amt),
                    count=int(count),
                    is_archived=False,
                )
            )

    _extra("income", income_bucket)
    _extra("expense", expense_bucket)
    lines.sort(
        key=lambda row: (
            0 if row.type == "income" else 1,
            row.name in {"Unassigned", "Removed ledger"},
            row.is_archived,
            row.name.lower(),
        )
    )
    return lines


def assemble_project_pl(
    ledger_lines: list[WorkflowLedgerLine],
    income_cells: dict[tuple[int | None, int | None], list],
    expense_cells: dict[tuple[int | None, int | None], list],
    project_names: dict[int, str],
) -> WorkflowProjectPLOut:
    """Ledgers down the side, projects across, for one financial year."""
    project_ids: set[int | None] = set()
    for cells in (income_cells, expense_cells):
        for (_ledger_id, project_id), (amt, count) in cells.items():
            if amt != 0 or int(count) != 0:
                project_ids.add(project_id)

    def _project_sort(project_id: int | None) -> tuple:
        if project_id is None:
            return (1, "", 0)
        return (0, project_names.get(project_id, "Removed project").lower(), project_id)

    ordered = sorted(project_ids, key=_project_sort)
    columns = [
        WorkflowProjectCol(
            project_id=project_id,
            name="No project" if project_id is None else project_names.get(project_id, "Removed project"),
        )
        for project_id in ordered
    ]

    def _rows(kind: str, cells: dict[tuple[int | None, int | None], list]) -> list[WorkflowProjectLedgerRow]:
        built: list[WorkflowProjectLedgerRow] = []
        for line in ledger_lines:
            if line.type != kind or (line.amount == 0 and line.count == 0):
                continue
            amounts = [
                quantize_money(cells.get((line.ledger_id, project_id), (Decimal("0"), 0))[0])
                for project_id in ordered
            ]
            built.append(
                WorkflowProjectLedgerRow(
                    ledger_id=line.ledger_id,
                    ledger_name=line.name,
                    ledger_type=kind,
                    amounts=amounts,
                    total=line.amount,
                )
            )
        return built

    income_rows = _rows("income", income_cells)
    expense_rows = _rows("expense", expense_cells)

    def _col_totals(rows: list[WorkflowProjectLedgerRow]) -> list[Decimal]:
        return [
            quantize_money(sum((row.amounts[index] for row in rows), Decimal("0")))
            for index in range(len(ordered))
        ]

    income_totals = _col_totals(income_rows)
    expense_totals = _col_totals(expense_rows)
    net_totals = [
        quantize_money(income_totals[index] - expense_totals[index]) for index in range(len(ordered))
    ]
    total_income = quantize_money(sum((row.total for row in income_rows), Decimal("0")))
    total_expenses = quantize_money(sum((row.total for row in expense_rows), Decimal("0")))
    return WorkflowProjectPLOut(
        projects=columns,
        income_rows=income_rows,
        expense_rows=expense_rows,
        income_totals=income_totals,
        expense_totals=expense_totals,
        net_totals=net_totals,
        total_income=total_income,
        total_expenses=total_expenses,
        total_net=quantize_money(total_income - total_expenses),
    )


def assemble_month_pl(
    ledger_lines: list[WorkflowLedgerLine],
    income_cells: dict[tuple[int | None, int], list],
    expense_cells: dict[tuple[int | None, int], list],
    months: list[WorkflowMonthCol],
) -> WorkflowMonthPLOut:
    """Ledgers down the side, the twelve financial-year months across."""
    width = len(months)

    def _rows(kind: str, cells: dict[tuple[int | None, int], list]) -> list[WorkflowMonthLedgerRow]:
        built: list[WorkflowMonthLedgerRow] = []
        for line in ledger_lines:
            if line.type != kind or (line.amount == 0 and line.count == 0):
                continue
            amounts = [
                quantize_money(cells.get((line.ledger_id, index), (Decimal("0"), 0))[0])
                for index in range(width)
            ]
            built.append(
                WorkflowMonthLedgerRow(
                    ledger_id=line.ledger_id,
                    ledger_name=line.name,
                    ledger_type=kind,
                    amounts=amounts,
                    total=line.amount,
                )
            )
        return built

    income_rows = _rows("income", income_cells)
    expense_rows = _rows("expense", expense_cells)

    def _col_totals(rows: list[WorkflowMonthLedgerRow]) -> list[Decimal]:
        return [
            quantize_money(sum((row.amounts[index] for row in rows), Decimal("0")))
            for index in range(width)
        ]

    income_totals = _col_totals(income_rows)
    expense_totals = _col_totals(expense_rows)
    net_totals = [
        quantize_money(income_totals[index] - expense_totals[index]) for index in range(width)
    ]
    total_income = quantize_money(sum((row.total for row in income_rows), Decimal("0")))
    total_expenses = quantize_money(sum((row.total for row in expense_rows), Decimal("0")))
    return WorkflowMonthPLOut(
        months=months,
        income_rows=income_rows,
        expense_rows=expense_rows,
        month_income_totals=income_totals,
        month_expense_totals=expense_totals,
        month_net_totals=net_totals,
        total_income=total_income,
        total_expenses=total_expenses,
        net_result=quantize_money(total_income - total_expenses),
    )


def build_workflow_report(
    db: Session,
    profile: UserProfile,
    fy_start_year: int | None = None,
    calendar_year: int | None = None,
) -> WorkflowReportOut:
    fy_start_month = int(profile.fy_start_month or profile_pref(db, profile.id, "fy_start_month", "3"))
    currency = profile.currency or profile_pref(db, profile.id, "currency", "ZAR") or "ZAR"
    ref = date.today()
    current_fy = fy_start_year_for(ref, fy_start_month)
    primary_y = int(fy_start_year) if fy_start_year is not None else current_fy
    d_from, d_to = fy_bounds(date(primary_y, fy_start_month, 1), fy_start_month)

    years: set[int] = {current_fy}

    def in_year(when: date | None) -> bool:
        if when is None:
            return False
        years.add(fy_start_year_for(when, fy_start_month))
        return d_from <= when <= d_to

    # By project ignores the financial year and uses January–December.
    ref_year = ref.year
    primary_calendar = int(calendar_year) if calendar_year is not None else ref_year
    cal_from = date(primary_calendar, 1, 1)
    cal_to = date(primary_calendar, 12, 31)
    calendar_years: set[int] = {ref_year, primary_calendar}

    def in_calendar(when: date | None) -> bool:
        if when is None:
            return False
        calendar_years.add(when.year)
        return cal_from <= when <= cal_to

    docs = (
        db.query(PracticeDocument)
        .filter(
            PracticeDocument.user_profile_id == profile.id,
            PracticeDocument.is_archived.is_(False),
            PracticeDocument.status != DocumentStatus.VOID.value,
        )
        .all()
    )
    exp_rows = (
        db.query(PracticeExpense)
        .filter(
            PracticeExpense.user_profile_id == profile.id,
            PracticeExpense.is_archived.is_(False),
        )
        .all()
    )
    pay_rows = (
        db.query(PracticeEntry)
        .filter(
            PracticeEntry.user_profile_id == profile.id,
            PracticeEntry.entry_type == EntryType.PAYMENT.value,
        )
        .all()
    )
    wage_rows = (
        db.query(PracticeWage)
        .filter(PracticeWage.user_profile_id == profile.id)
        .all()
    )
    travel_rows = (
        db.query(PracticeTravel)
        .filter(PracticeTravel.user_profile_id == profile.id)
        .all()
    )

    quotes: list[WorkflowReportLine] = []
    invoices: list[WorkflowReportLine] = []
    expenses: list[WorkflowReportLine] = []
    payments: list[WorkflowReportLine] = []
    wages: list[WorkflowReportLine] = []

    for row in docs:
        when = _doc_date(row)
        in_calendar(when)
        if not in_year(when):
            continue
        party = getattr(row, "party", None)
        project = getattr(row, "project", None)
        line = WorkflowReportLine(
            id=row.id,
            kind=row.kind,
            occurred_on=when,
            number=row.number,
            title=row.title,
            client_name=party.name if party else None,
            project_id=row.project_id,
            project_name=project.name if project else None,
            document_id=row.id,
            status=row.status,
            amount=quantize_money(row.amount),
        )
        if row.kind == DocumentKind.QUOTE.value:
            quotes.append(line)
        elif row.kind == DocumentKind.INVOICE.value:
            invoices.append(line)

    for row in exp_rows:
        when = _expense_date(row)
        in_calendar(when)
        if not in_year(when):
            continue
        project = getattr(row, "project", None)
        client = getattr(project, "client", None) if project else None
        vendor = (getattr(row, "vendor_name", None) or "").strip()
        expenses.append(
            WorkflowReportLine(
                id=row.id,
                kind="expense",
                occurred_on=when,
                title=f"{row.description} · {vendor}" if vendor else row.description,
                client_name=client.name if client else None,
                project_id=row.project_id,
                project_name=project.name if project else None,
                amount=quantize_money(row.amount),
            )
        )

    for row in pay_rows:
        when = _payment_date(row)
        in_calendar(when)
        if not in_year(when):
            continue
        project = getattr(row, "project", None)
        client = getattr(project, "client", None) if project else None
        payments.append(
            WorkflowReportLine(
                id=row.id,
                kind="payment",
                occurred_on=when,
                title=row.title,
                client_name=client.name if client else None,
                project_id=row.project_id,
                project_name=project.name if project else None,
                document_id=row.document_id,
                amount=quantize_money(row.amount or 0),
            )
        )

    for row in wage_rows:
        when = _wage_date(row)
        in_calendar(when)
        if not in_year(when):
            continue
        staff = db.get(PracticeStaff, row.staff_id)
        project = db.get(PracticeProject, row.project_id)
        wages.append(
            WorkflowReportLine(
                id=row.id,
                kind="wage",
                occurred_on=when,
                title=f"Wages · {staff.name}" if staff else "Wages",
                client_name=staff.name if staff else None,
                project_id=row.project_id,
                project_name=project.name if project else None,
                amount=quantize_money(row.amount),
            )
        )

    for row in travel_rows:
        when = _as_date(row.occurred_on) or _as_date(row.created_at)
        in_year(when)
        in_calendar(when)

    options: list[WorkflowYearOption] = []
    for y in sorted(years, reverse=True):
        start, end = fy_bounds(date(y, fy_start_month, 1), fy_start_month)
        options.append(
            WorkflowYearOption(
                fy_start_year=y,
                label=fy_label(y, fy_start_month),
                date_from=start,
                date_to=end,
                is_current=y == current_fy,
                has_data=y == current_fy or y in years,
            )
        )
    calendar_options = [
        WorkflowCalendarYear(
            year=y,
            label=f"Year {y}",
            is_current=y == ref_year,
        )
        for y in sorted(calendar_years)
    ]

    ledger_rows = (
        db.query(PracticeLedger)
        .filter(PracticeLedger.user_profile_id == profile.id)
        .all()
    )
    ledger_types = {row.id: row.type for row in ledger_rows}
    month_keys = fy_month_keys(primary_y, fy_start_month)
    month_index = {(yy, mm): i for i, (yy, mm) in enumerate(month_keys)}
    months = [
        WorkflowMonthCol(
            month_index=i,
            month=f"{yy:04d}-{mm:02d}",
            month_name=date(yy, mm, 1).strftime("%b"),
            label=date(yy, mm, 1).strftime("%b %Y"),
        )
        for i, (yy, mm) in enumerate(month_keys)
    ]

    def _add_pl(
        bucket: dict[int | None, list],
        cells: dict[tuple[int | None, int | None], list],
        month_cells: dict[tuple[int | None, int], list],
        ledger_id: int | None,
        project_id: int | None,
        when: date | None,
        amount: Decimal,
        months: bool = True,
    ) -> None:
        slot = bucket.setdefault(ledger_id, [Decimal("0"), 0])
        slot[0] += amount
        slot[1] += 1
        cell = cells.setdefault((ledger_id, project_id), [Decimal("0"), 0])
        cell[0] += amount
        cell[1] += 1
        if not months or when is None:
            return
        idx = month_index.get((when.year, when.month))
        if idx is None:
            return
        month_slot = month_cells.setdefault((ledger_id, idx), [Decimal("0"), 0])
        month_slot[0] += amount
        month_slot[1] += 1

    income_pl: dict[int | None, list] = {}
    expense_pl: dict[int | None, list] = {}
    income_cells: dict[tuple[int | None, int | None], list] = {}
    expense_cells: dict[tuple[int | None, int | None], list] = {}
    income_months: dict[tuple[int | None, int], list] = {}
    expense_months: dict[tuple[int | None, int], list] = {}
    cal_income_pl: dict[int | None, list] = {}
    cal_expense_pl: dict[int | None, list] = {}
    cal_income_cells: dict[tuple[int | None, int | None], list] = {}
    cal_expense_cells: dict[tuple[int | None, int | None], list] = {}

    def _add_calendar(kind: str, ledger_id: int | None, project_id: int | None, when: date | None, amount: Decimal) -> None:
        if not in_calendar(when):
            return
        if kind == "income":
            _add_pl(
                cal_income_pl,
                cal_income_cells,
                income_months,
                ledger_id,
                project_id,
                when,
                amount,
                months=False,
            )
        else:
            _add_pl(
                cal_expense_pl,
                cal_expense_cells,
                expense_months,
                ledger_id,
                project_id,
                when,
                amount,
                months=False,
            )

    for row in docs:
        when = _doc_date(row)
        if row.kind != DocumentKind.INVOICE.value:
            continue
        amount = to_decimal(row.amount)
        if in_year(when):
            _add_pl(
                income_pl,
                income_cells,
                income_months,
                row.income_ledger_id,
                row.project_id,
                when,
                amount,
            )
        _add_calendar("income", row.income_ledger_id, row.project_id, when, amount)
    for row in exp_rows:
        when = _expense_date(row)
        amount = to_decimal(row.amount)
        if in_year(when):
            _add_pl(
                expense_pl,
                expense_cells,
                expense_months,
                row.ledger_id,
                row.project_id,
                when,
                amount,
            )
        _add_calendar("expense", row.ledger_id, row.project_id, when, amount)
    for row in wage_rows:
        when = _wage_date(row)
        amt = to_decimal(row.amount)
        if amt == 0:
            continue
        if in_year(when):
            _add_pl(
                expense_pl,
                expense_cells,
                expense_months,
                getattr(row, "ledger_id", None),
                row.project_id,
                when,
                amt,
            )
        _add_calendar("expense", getattr(row, "ledger_id", None), row.project_id, when, amt)
    for row in pay_rows:
        when = _payment_date(row)
        lid = getattr(row, "ledger_id", None)
        if not lid:
            continue
        amt = to_decimal(row.amount)
        kind = ledger_types.get(lid)
        linked = row.document_id is not None or bool(row.document_ids)
        if in_year(when):
            if kind == "expense":
                _add_pl(expense_pl, expense_cells, expense_months, lid, row.project_id, when, -amt)
            elif kind == "income":
                _add_pl(income_pl, income_cells, income_months, lid, row.project_id, when, amt)
        if kind == "expense":
            _add_calendar("expense", lid, row.project_id, when, -amt)
        elif kind == "income" and not linked:
            # A receipt against an invoice is cash. The invoice already carries the income.
            _add_calendar("income", lid, row.project_id, when, amt)
    for row in travel_rows:
        when = _as_date(row.occurred_on) or _as_date(row.created_at)
        amt = to_decimal(row.amount)
        if amt == 0:
            continue
        if in_year(when):
            _add_pl(
                expense_pl,
                expense_cells,
                expense_months,
                row.ledger_id,
                row.project_id,
                when,
                amt,
            )
        _add_calendar("expense", row.ledger_id, row.project_id, when, amt)

    ledger_lines = assemble_workflow_ledgers(ledger_rows, income_pl, expense_pl)
    project_names = {
        row.id: row.name
        for row in db.query(PracticeProject)
        .filter(PracticeProject.user_profile_id == profile.id)
        .all()
    }
    calendar_lines = assemble_workflow_ledgers(ledger_rows, cal_income_pl, cal_expense_pl)
    project_pl = assemble_project_pl(
        calendar_lines, cal_income_cells, cal_expense_cells, project_names
    )
    month_pl = assemble_month_pl(ledger_lines, income_months, expense_months, months)

    def _pl_from(kind: str) -> list[WorkflowPLLine]:
        picked = [
            WorkflowPLLine(
                ledger_id=row.ledger_id,
                ledger_name=row.name,
                amount=row.amount,
                count=row.count,
            )
            for row in ledger_lines
            if row.type == kind and (row.amount != 0 or row.count)
        ]
        return picked

    income_lines = _pl_from("income")
    expense_lines = _pl_from("expense")
    income_total = sum((r.amount for r in income_lines), Decimal("0"))
    expense_total = sum((r.amount for r in expense_lines), Decimal("0"))

    q_total = sum((r.amount for r in quotes), Decimal("0"))
    i_total = sum((r.amount for r in invoices), Decimal("0"))
    e_total = sum((r.amount for r in expenses), Decimal("0"))
    p_total = sum((r.amount for r in payments), Decimal("0"))
    w_total = sum((r.amount for r in wages), Decimal("0"))

    return WorkflowReportOut(
        currency=currency,
        fy_start_month=fy_start_month,
        primary_fy_start_year=primary_y,
        primary_label=fy_label(primary_y, fy_start_month),
        date_from=d_from,
        date_to=d_to,
        available_years=options,
        calendar_year=primary_calendar,
        calendar_label=f"Year {primary_calendar}",
        available_calendar_years=calendar_options,
        quotes=_sort_lines(quotes),
        invoices=_sort_lines(invoices),
        payments=_sort_lines(payments),
        expenses=_sort_lines(expenses),
        wages=_sort_lines(wages),
        ledgers=ledger_lines,
        totals=StatementTotals(
            quotes=quantize_money(q_total),
            invoices=quantize_money(i_total),
            expenses=quantize_money(e_total),
            wages=quantize_money(w_total),
            net=quantize_money(i_total - e_total - w_total),
            payments=quantize_money(p_total),
        ),
        pl=WorkflowPLOut(
            income=income_lines,
            expenses=expense_lines,
            income_total=quantize_money(income_total),
            expense_total=quantize_money(expense_total),
            net=quantize_money(income_total - expense_total),
        ),
        month_pl=month_pl,
        project_pl=project_pl,
    )
