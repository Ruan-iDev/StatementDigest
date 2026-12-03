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
    PartyKind,
    PracticeDocument,
    PracticeEntry,
    PracticeExpense,
    PracticeLedger,
    PracticeParty,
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
    WorkflowPlDetailLine,
    WorkflowPlDetailOut,
    WorkflowPLLine,
    WorkflowPLOut,
    WorkflowProjectCol,
    WorkflowProjectLedgerRow,
    WorkflowProjectPLOut,
    WorkflowReportLine,
    WorkflowReportOut,
    WorkflowSupplierRow,
    WorkflowSupplierSpendOut,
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


def _vendor_slot(row, supplier_names: dict[int, str]) -> tuple[str, str, int | None]:
    """The vendor row key, the name to show, and a supplier card id when the name is that card.

    A typed vendor wins. A blank vendor uses the linked supplier card. Otherwise the row is
    No vendor. The key ignores case so Pump and pump are one row.
    """
    supplier_id = getattr(row, "supplier_id", None)
    vendor = (getattr(row, "vendor_name", None) or "").strip()
    if not vendor and supplier_id is not None:
        vendor = (supplier_names.get(supplier_id) or "").strip()
    if vendor:
        kept_id = supplier_id if supplier_id in supplier_names else None
        return vendor.casefold(), vendor, kept_id
    return "\0no-vendor", "No vendor", None


def assemble_supplier_spend(
    expenses,
    supplier_names: dict[int, str],
    month_index: dict[tuple[int, int], int],
    in_year,
) -> tuple[list[WorkflowSupplierRow], list[Decimal], Decimal]:
    """Expenses in this financial year, one row per vendor, on the profit-and-loss months.

    The row is the vendor written on the expense. The ledger it was posted to is ignored.
    A blank vendor uses the linked supplier card name, then "No vendor". Wages, travel,
    and payments are not expenses, so they are not passed in.
    """
    slots: dict[str, dict] = {}
    for row in expenses:
        when = _expense_date(row)
        if not in_year(when) or when is None:
            continue
        idx = month_index.get((when.year, when.month))
        if idx is None:
            continue
        key, name, kept_id = _vendor_slot(row, supplier_names)
        slot = slots.get(key)
        if slot is None:
            slot = {
                "supplier_id": kept_id,
                "name": name,
                "amounts": [Decimal("0")] * 12,
            }
            slots[key] = slot
        elif slot["supplier_id"] is None and kept_id is not None:
            slot["supplier_id"] = kept_id
        slot["amounts"][idx] += to_decimal(getattr(row, "amount", 0) or 0)

    built: list[WorkflowSupplierRow] = []
    for key, slot in slots.items():
        amounts = [quantize_money(amount) for amount in slot["amounts"]]
        total = quantize_money(sum(amounts, Decimal("0")))
        if total == 0:
            continue
        built.append(
            WorkflowSupplierRow(
                supplier_id=slot["supplier_id"],
                supplier_name=slot["name"],
                blank=key == "\0no-vendor",
                amounts=amounts,
                total=total,
            )
        )
    built.sort(key=lambda row: (row.supplier_name == "No vendor", row.supplier_name.casefold()))
    width = 12
    month_totals = [
        quantize_money(sum((row.amounts[index] for row in built), Decimal("0"))) for index in range(width)
    ]
    total = quantize_money(sum(month_totals, Decimal("0")))
    return built, month_totals, total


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

    from app.modules.practice.commerce import _paid_and_balance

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
        paid_amount = Decimal("0")
        balance_amount = Decimal("0")
        if row.kind == DocumentKind.INVOICE.value:
            paid_amount, balance_amount = _paid_and_balance(db, row)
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
            amount_paid=quantize_money(paid_amount),
            balance=quantize_money(balance_amount),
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
    supplier_names = {
        row.id: row.name
        for row in db.query(PracticeParty)
        .filter(
            PracticeParty.user_profile_id == profile.id,
            PracticeParty.kind == PartyKind.SUPPLIER.value,
        )
        .all()
    }
    supplier_rows, supplier_month_totals, supplier_total = assemble_supplier_spend(
        exp_rows, supplier_names, month_index, in_year
    )
    supplier_spend = WorkflowSupplierSpendOut(
        months=months,
        rows=supplier_rows,
        month_totals=supplier_month_totals,
        total=supplier_total,
    )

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
        supplier_spend=supplier_spend,
    )


def workflow_pl_detail(
    db: Session,
    profile: UserProfile,
    *,
    fy_start_year: int | None,
    ledger_id: int | None,
    ledger_type: str,
    month: str,
) -> WorkflowPlDetailOut:
    """Captures that add up to one financial-year profit and loss ledger cell.

    Income-ledger payments are included even when they are linked to an invoice.
    That is how the month grid is added up, so the list total matches the cell.
    """
    if ledger_type not in {"income", "expense"}:
        raise ValueError("type")
    fy_start_month = int(profile.fy_start_month or profile_pref(db, profile.id, "fy_start_month", "3"))
    currency = profile.currency or profile_pref(db, profile.id, "currency", "ZAR") or "ZAR"
    primary_y = int(fy_start_year) if fy_start_year is not None else fy_start_year_for(date.today(), fy_start_month)
    d_from, d_to = fy_bounds(date(primary_y, fy_start_month, 1), fy_start_month)
    month_keys = fy_month_keys(primary_y, fy_start_month)
    month_index = {(yy, mm): i for i, (yy, mm) in enumerate(month_keys)}

    month_key = (month or "").strip()
    if month_key == "total":
        month_idx: int | None = None
        month_label = fy_label(primary_y, fy_start_month)
    else:
        parts = month_key.split("-")
        if len(parts) != 2 or len(parts[0]) != 4 or len(parts[1]) != 2:
            raise ValueError("month")
        try:
            yy, mm = int(parts[0]), int(parts[1])
        except ValueError as exc:
            raise ValueError("month") from exc
        if (yy, mm) not in month_index:
            raise ValueError("month")
        month_idx = month_index[(yy, mm)]
        month_label = date(yy, mm, 1).strftime("%b %Y")

    def in_cell(when: date | None) -> bool:
        if when is None or when < d_from or when > d_to:
            return False
        if month_idx is None:
            return True
        return month_index.get((when.year, when.month)) == month_idx

    ledger = db.get(PracticeLedger, ledger_id) if ledger_id is not None else None
    if ledger is not None and ledger.user_profile_id != profile.id:
        ledger = None
    if ledger_id is None:
        ledger_name = "Unassigned"
    elif ledger is not None:
        ledger_name = ledger.name
    else:
        ledger_name = "Removed ledger"

    project_names = {
        row.id: row.name
        for row in db.query(PracticeProject).filter(PracticeProject.user_profile_id == profile.id).all()
    }
    ledger_types = {
        row.id: row.type
        for row in db.query(PracticeLedger).filter(PracticeLedger.user_profile_id == profile.id).all()
    }
    staff_names: dict[int, str] = {}

    def staff_name(staff_id: int | None) -> str | None:
        if not staff_id:
            return None
        if staff_id not in staff_names:
            row = db.get(PracticeStaff, staff_id)
            staff_names[staff_id] = row.name if row is not None and row.user_profile_id == profile.id else ""
        return staff_names[staff_id] or None

    lines: list[WorkflowPlDetailLine] = []

    def add(
        kind: str,
        source_id: int,
        when: date | None,
        amount: Decimal,
        title: str,
        project_id: int | None,
        number: str | None = None,
        document_id: int | None = None,
    ) -> None:
        lines.append(
            WorkflowPlDetailLine(
                kind=kind,
                id=source_id,
                occurred_on=when,
                number=number,
                title=title or kind,
                project_id=project_id,
                project_name=project_names.get(project_id) if project_id is not None else None,
                document_id=document_id,
                amount=quantize_money(amount),
            )
        )

    if ledger_type == "income":
        docs = (
            db.query(PracticeDocument)
            .filter(
                PracticeDocument.user_profile_id == profile.id,
                PracticeDocument.is_archived.is_(False),
                PracticeDocument.status != DocumentStatus.VOID.value,
                PracticeDocument.kind == DocumentKind.INVOICE.value,
            )
            .all()
        )
        for row in docs:
            when = _doc_date(row)
            if row.income_ledger_id != ledger_id or not in_cell(when):
                continue
            add("invoice", row.id, when, to_decimal(row.amount), row.title, row.project_id, row.number, row.id)
    else:
        exp_rows = (
            db.query(PracticeExpense)
            .filter(
                PracticeExpense.user_profile_id == profile.id,
                PracticeExpense.is_archived.is_(False),
            )
            .all()
        )
        for row in exp_rows:
            when = _expense_date(row)
            if row.ledger_id != ledger_id or not in_cell(when):
                continue
            vendor = (row.vendor_name or "").strip()
            title = f"{row.description} · {vendor}" if vendor else row.description
            add("expense", row.id, when, to_decimal(row.amount), title, row.project_id)
        wage_rows = db.query(PracticeWage).filter(PracticeWage.user_profile_id == profile.id).all()
        for row in wage_rows:
            when = _wage_date(row)
            amt = to_decimal(row.amount)
            if amt == 0 or getattr(row, "ledger_id", None) != ledger_id or not in_cell(when):
                continue
            who = staff_name(row.staff_id)
            add("salary", row.id, when, amt, f"Wages · {who}" if who else "Wages", row.project_id)
        travel_rows = db.query(PracticeTravel).filter(PracticeTravel.user_profile_id == profile.id).all()
        for row in travel_rows:
            when = _as_date(row.occurred_on) or _as_date(row.created_at)
            amt = to_decimal(row.amount)
            if amt == 0 or row.ledger_id != ledger_id or not in_cell(when):
                continue
            who = staff_name(row.staff_id)
            note = (row.notes or "").strip()
            title = note or "Travel"
            if who:
                title = f"{title} · {who}"
            add("travel", row.id, when, amt, title, row.project_id)

    pay_rows = (
        db.query(PracticeEntry)
        .filter(
            PracticeEntry.user_profile_id == profile.id,
            PracticeEntry.entry_type == EntryType.PAYMENT.value,
        )
        .all()
    )
    for row in pay_rows:
        lid = getattr(row, "ledger_id", None)
        if not lid or lid != ledger_id:
            continue
        when = _payment_date(row)
        if not in_cell(when):
            continue
        kind = ledger_types.get(lid)
        amt = to_decimal(row.amount)
        if ledger_type == "expense" and kind == "expense":
            add("payment", row.id, when, -amt, row.title or "Payment", row.project_id, None, row.document_id)
        elif ledger_type == "income" and kind == "income":
            add("payment", row.id, when, amt, row.title or "Payment", row.project_id, None, row.document_id)

    lines.sort(key=lambda row: (row.occurred_on or date.min, row.kind, row.id))
    total = quantize_money(sum((row.amount for row in lines), Decimal("0")))
    return WorkflowPlDetailOut(
        ledger_id=ledger_id,
        ledger_name=ledger_name,
        ledger_type=ledger_type,
        month=month_key,
        month_label=month_label,
        currency=currency,
        amount=total,
        lines=lines,
    )


def _detail_out(
    lines: list[WorkflowPlDetailLine],
    *,
    ledger_id: int | None,
    ledger_name: str,
    ledger_type: str,
    month: str,
    month_label: str,
    currency: str,
) -> WorkflowPlDetailOut:
    lines.sort(key=lambda row: (row.occurred_on or date.min, row.kind, row.id))
    total = quantize_money(sum((row.amount for row in lines), Decimal("0")))
    return WorkflowPlDetailOut(
        ledger_id=ledger_id,
        ledger_name=ledger_name,
        ledger_type=ledger_type,
        month=month,
        month_label=month_label,
        currency=currency,
        amount=total,
        lines=lines,
    )


def _fy_cell_month(
    profile: UserProfile,
    db: Session,
    fy_start_year: int | None,
    month: str,
) -> tuple[int, str, str, date, date, dict[tuple[int, int], int], int | None]:
    fy_start_month = int(profile.fy_start_month or profile_pref(db, profile.id, "fy_start_month", "3"))
    currency = profile.currency or profile_pref(db, profile.id, "currency", "ZAR") or "ZAR"
    primary_y = int(fy_start_year) if fy_start_year is not None else fy_start_year_for(date.today(), fy_start_month)
    d_from, d_to = fy_bounds(date(primary_y, fy_start_month, 1), fy_start_month)
    month_keys = fy_month_keys(primary_y, fy_start_month)
    month_index = {(yy, mm): i for i, (yy, mm) in enumerate(month_keys)}
    month_key = (month or "").strip()
    if month_key == "total":
        return fy_start_month, currency, fy_label(primary_y, fy_start_month), d_from, d_to, month_index, None
    parts = month_key.split("-")
    if len(parts) != 2 or len(parts[0]) != 4 or len(parts[1]) != 2:
        raise ValueError("month")
    try:
        yy, mm = int(parts[0]), int(parts[1])
    except ValueError as exc:
        raise ValueError("month") from exc
    if (yy, mm) not in month_index:
        raise ValueError("month")
    return fy_start_month, currency, date(yy, mm, 1).strftime("%b %Y"), d_from, d_to, month_index, month_index[(yy, mm)]


def workflow_supplier_detail(
    db: Session,
    profile: UserProfile,
    *,
    fy_start_year: int | None,
    vendor: str,
    blank: bool,
    all_vendors: bool,
    month: str,
) -> WorkflowPlDetailOut:
    """Expenses that add up to one By vendor cell. Wages, travel, and payments are left out."""
    _fy_month, currency, month_label, d_from, d_to, month_index, month_idx = _fy_cell_month(
        profile, db, fy_start_year, month
    )
    wanted = (vendor or "").strip()
    if not all_vendors and not blank and not wanted:
        raise ValueError("vendor")

    def in_cell(when: date | None) -> bool:
        if when is None or when < d_from or when > d_to:
            return False
        if month_idx is None:
            return True
        return month_index.get((when.year, when.month)) == month_idx

    supplier_names = {
        row.id: row.name
        for row in db.query(PracticeParty)
        .filter(
            PracticeParty.user_profile_id == profile.id,
            PracticeParty.kind == PartyKind.SUPPLIER.value,
        )
        .all()
    }
    ledger_names = {
        row.id: row.name
        for row in db.query(PracticeLedger).filter(PracticeLedger.user_profile_id == profile.id).all()
    }
    project_names = {
        row.id: row.name
        for row in db.query(PracticeProject).filter(PracticeProject.user_profile_id == profile.id).all()
    }

    def matches(row) -> bool:
        if all_vendors:
            return True
        key, _name, _kept = _vendor_slot(row, supplier_names)
        if blank:
            return key == "\0no-vendor"
        return key == wanted.casefold()

    lines: list[WorkflowPlDetailLine] = []
    exp_rows = (
        db.query(PracticeExpense)
        .filter(
            PracticeExpense.user_profile_id == profile.id,
            PracticeExpense.is_archived.is_(False),
        )
        .all()
    )
    for row in exp_rows:
        when = _expense_date(row)
        if not in_cell(when) or not matches(row):
            continue
        description = (row.description or "").strip() or "Expense"
        ledger_label = ledger_names.get(row.ledger_id) if row.ledger_id else None
        title = f"{description} · {ledger_label}" if ledger_label else description
        lines.append(
            WorkflowPlDetailLine(
                kind="expense",
                id=row.id,
                occurred_on=when,
                title=title,
                project_id=row.project_id,
                project_name=project_names.get(row.project_id) if row.project_id is not None else None,
                amount=quantize_money(to_decimal(row.amount)),
            )
        )
    label = "All vendors" if all_vendors else ("No vendor" if blank else wanted)
    return _detail_out(
        lines,
        ledger_id=None,
        ledger_name=label,
        ledger_type="expense",
        month=(month or "").strip(),
        month_label=month_label,
        currency=currency,
    )


def workflow_project_detail(
    db: Session,
    profile: UserProfile,
    *,
    calendar_year: int | None,
    ledger_id: int | None,
    ledger_type: str,
    project: str,
    all_ledgers: bool,
) -> WorkflowPlDetailOut:
    """Captures that add up to one By project cell, using the calendar-year rules.

    A receipt linked to an invoice is not added again on an income ledger. An
    expense-ledger payment is subtracted. Section totals pass all_ledgers.
    """
    if ledger_type not in {"income", "expense"}:
        raise ValueError("type")
    project_key = (project or "").strip()
    if project_key == "total":
        all_projects = True
        wanted_project: int | None = None
    elif project_key == "none":
        all_projects = False
        wanted_project = None
    else:
        try:
            wanted_project = int(project_key)
        except ValueError as exc:
            raise ValueError("project") from exc
        if wanted_project < 1:
            raise ValueError("project")
        all_projects = False

    year = int(calendar_year) if calendar_year is not None else date.today().year
    if year < 1900 or year > 2500:
        raise ValueError("year")
    start, end = date(year, 1, 1), date(year, 12, 31)
    currency = profile.currency or profile_pref(db, profile.id, "currency", "ZAR") or "ZAR"

    def in_year(when: date | None) -> bool:
        return when is not None and start <= when <= end

    def on_project(project_id: int | None) -> bool:
        if all_projects:
            return True
        return project_id == wanted_project

    def on_ledger(source_ledger_id: int | None) -> bool:
        if all_ledgers:
            return True
        return source_ledger_id == ledger_id

    ledger = db.get(PracticeLedger, ledger_id) if ledger_id is not None else None
    if ledger is not None and ledger.user_profile_id != profile.id:
        ledger = None
    if all_ledgers:
        ledger_name = "Total income" if ledger_type == "income" else "Total expenses"
    elif ledger_id is None:
        ledger_name = "Unassigned"
    elif ledger is not None:
        ledger_name = ledger.name
    else:
        ledger_name = "Removed ledger"

    project_names = {
        row.id: row.name
        for row in db.query(PracticeProject).filter(PracticeProject.user_profile_id == profile.id).all()
    }
    ledger_types = {
        row.id: row.type
        for row in db.query(PracticeLedger).filter(PracticeLedger.user_profile_id == profile.id).all()
    }
    if all_projects:
        place = f"Year {year}"
    elif wanted_project is None:
        place = "No project"
    else:
        place = project_names.get(wanted_project, "Removed project")

    staff_names: dict[int, str] = {}

    def staff_name(staff_id: int | None) -> str | None:
        if not staff_id:
            return None
        if staff_id not in staff_names:
            row = db.get(PracticeStaff, staff_id)
            staff_names[staff_id] = row.name if row is not None and row.user_profile_id == profile.id else ""
        return staff_names[staff_id] or None

    lines: list[WorkflowPlDetailLine] = []

    def add(
        kind: str,
        source_id: int,
        when: date | None,
        amount: Decimal,
        title: str,
        project_id: int | None,
        number: str | None = None,
        document_id: int | None = None,
    ) -> None:
        lines.append(
            WorkflowPlDetailLine(
                kind=kind,
                id=source_id,
                occurred_on=when,
                number=number,
                title=title or kind,
                project_id=project_id,
                project_name=project_names.get(project_id) if project_id is not None else None,
                document_id=document_id,
                amount=quantize_money(amount),
            )
        )

    if ledger_type == "income":
        docs = (
            db.query(PracticeDocument)
            .filter(
                PracticeDocument.user_profile_id == profile.id,
                PracticeDocument.is_archived.is_(False),
                PracticeDocument.status != DocumentStatus.VOID.value,
                PracticeDocument.kind == DocumentKind.INVOICE.value,
            )
            .all()
        )
        for row in docs:
            when = _doc_date(row)
            if not on_ledger(row.income_ledger_id) or not on_project(row.project_id) or not in_year(when):
                continue
            add("invoice", row.id, when, to_decimal(row.amount), row.title, row.project_id, row.number, row.id)
    else:
        exp_rows = (
            db.query(PracticeExpense)
            .filter(
                PracticeExpense.user_profile_id == profile.id,
                PracticeExpense.is_archived.is_(False),
            )
            .all()
        )
        for row in exp_rows:
            when = _expense_date(row)
            if not on_ledger(row.ledger_id) or not on_project(row.project_id) or not in_year(when):
                continue
            vendor = (row.vendor_name or "").strip()
            title = f"{row.description} · {vendor}" if vendor else (row.description or "Expense")
            add("expense", row.id, when, to_decimal(row.amount), title, row.project_id)
        wage_rows = db.query(PracticeWage).filter(PracticeWage.user_profile_id == profile.id).all()
        for row in wage_rows:
            when = _wage_date(row)
            amt = to_decimal(row.amount)
            if amt == 0 or not on_ledger(getattr(row, "ledger_id", None)) or not on_project(row.project_id) or not in_year(when):
                continue
            who = staff_name(row.staff_id)
            add("salary", row.id, when, amt, f"Wages · {who}" if who else "Wages", row.project_id)
        travel_rows = db.query(PracticeTravel).filter(PracticeTravel.user_profile_id == profile.id).all()
        for row in travel_rows:
            when = _as_date(row.occurred_on) or _as_date(row.created_at)
            amt = to_decimal(row.amount)
            if amt == 0 or not on_ledger(row.ledger_id) or not on_project(row.project_id) or not in_year(when):
                continue
            who = staff_name(row.staff_id)
            note = (row.notes or "").strip()
            title = note or "Travel"
            if who:
                title = f"{title} · {who}"
            add("travel", row.id, when, amt, title, row.project_id)

    pay_rows = (
        db.query(PracticeEntry)
        .filter(
            PracticeEntry.user_profile_id == profile.id,
            PracticeEntry.entry_type == EntryType.PAYMENT.value,
        )
        .all()
    )
    for row in pay_rows:
        lid = getattr(row, "ledger_id", None)
        if not lid or not on_ledger(lid) or not on_project(row.project_id):
            continue
        when = _payment_date(row)
        if not in_year(when):
            continue
        kind = ledger_types.get(lid)
        amt = to_decimal(row.amount)
        linked = row.document_id is not None or bool(row.document_ids)
        if ledger_type == "expense" and kind == "expense":
            add("payment", row.id, when, -amt, row.title or "Payment", row.project_id, None, row.document_id)
        elif ledger_type == "income" and kind == "income" and not linked:
            add("payment", row.id, when, amt, row.title or "Payment", row.project_id, None, row.document_id)

    return _detail_out(
        lines,
        ledger_id=None if all_ledgers else ledger_id,
        ledger_name=ledger_name,
        ledger_type=ledger_type,
        month=project_key,
        month_label=place,
        currency=currency,
    )
