"""Work Flow ledger totals for the year, and the profit and loss cut of those totals."""

from datetime import date
from decimal import Decimal
from types import SimpleNamespace

from app.modules.practice.overview import assemble_month_pl, assemble_project_pl, assemble_workflow_ledgers
from app.modules.practice.schemas import WorkflowMonthCol


def _ledger(ledger_id: int, name: str, kind: str, archived: bool = False) -> SimpleNamespace:
    return SimpleNamespace(id=ledger_id, name=name, type=kind, is_archived=archived)


def test_ledgers_keep_zero_balances_and_drop_empty_archived_rows():
    lines = assemble_workflow_ledgers(
        [
            _ledger(1, "Sales", "income"),
            _ledger(2, "Fuel", "expense"),
            _ledger(3, "Old hire", "expense", archived=True),
            _ledger(4, "Wages", "expense", archived=True),
        ],
        {1: [Decimal("1500"), 2]},
        {4: [Decimal("800"), 1], None: [Decimal("40"), 1]},
    )
    by_name = {row.name: row for row in lines}
    assert by_name["Sales"].amount == Decimal("1500.00")
    assert by_name["Sales"].count == 2
    assert by_name["Fuel"].amount == Decimal("0.00")
    assert by_name["Fuel"].count == 0
    assert "Old hire" not in by_name
    assert by_name["Wages"].is_archived is True
    assert by_name["Unassigned"].type == "expense"
    assert by_name["Unassigned"].amount == Decimal("40.00")
    assert [row.name for row in lines if row.type == "income"] == ["Sales"]


def test_profit_and_loss_uses_ledgers_that_moved():
    lines = assemble_workflow_ledgers(
        [_ledger(1, "Sales", "income"), _ledger(2, "Fuel", "expense")],
        {1: [Decimal("100"), 1]},
        {},
    )
    moved = [row for row in lines if row.amount != 0 or row.count]
    assert [row.name for row in moved] == ["Sales"]
    assert moved[0].amount == Decimal("100.00")


def test_project_pl_uses_the_same_ledgers_split_by_project():
    lines = assemble_workflow_ledgers(
        [
            _ledger(1, "Sales", "income"),
            _ledger(2, "Fuel", "expense"),
            _ledger(3, "Idle", "expense"),
        ],
        {1: [Decimal("1500"), 2]},
        {2: [Decimal("300"), 2]},
    )
    report = assemble_project_pl(
        lines,
        {
            (1, 10): [Decimal("1000"), 1],
            (1, None): [Decimal("500"), 1],
        },
        {
            (2, 20): [Decimal("200"), 1],
            (2, 10): [Decimal("100"), 1],
        },
        {10: "Zebra", 20: "Alpha", 99: "Unused"},
    )
    assert [col.name for col in report.projects] == ["Alpha", "Zebra", "No project"]
    assert [col.project_id for col in report.projects] == [20, 10, None]
    assert report.income_rows[0].ledger_name == "Sales"
    assert report.income_rows[0].amounts == [
        Decimal("0.00"),
        Decimal("1000.00"),
        Decimal("500.00"),
    ]
    assert report.income_rows[0].total == Decimal("1500.00")
    assert [row.ledger_name for row in report.expense_rows] == ["Fuel"]
    assert report.expense_rows[0].amounts == [
        Decimal("200.00"),
        Decimal("100.00"),
        Decimal("0.00"),
    ]
    assert report.income_totals == [Decimal("0.00"), Decimal("1000.00"), Decimal("500.00")]
    assert report.expense_totals == [Decimal("200.00"), Decimal("100.00"), Decimal("0.00")]
    assert report.net_totals == [Decimal("-200.00"), Decimal("900.00"), Decimal("500.00")]
    assert report.total_income == Decimal("1500.00")
    assert report.total_expenses == Decimal("300.00")
    assert report.total_net == Decimal("1200.00")


def test_month_pl_splits_the_same_ledgers_across_the_financial_year():
    lines = assemble_workflow_ledgers(
        [
            _ledger(1, "Sales", "income"),
            _ledger(2, "Fuel", "expense"),
            _ledger(3, "Idle", "income"),
        ],
        {1: [Decimal("1500"), 2]},
        {2: [Decimal("300"), 1]},
    )
    months = [
        WorkflowMonthCol(month_index=i, month=f"2026-{i + 1:02d}", month_name="M", label="M 2026")
        for i in range(12)
    ]
    report = assemble_month_pl(
        lines,
        {(1, 0): [Decimal("1000"), 1], (1, 2): [Decimal("500"), 1]},
        {(2, 1): [Decimal("300"), 1]},
        months,
    )
    assert len(report.months) == 12
    assert [row.ledger_name for row in report.income_rows] == ["Sales"]
    assert report.income_rows[0].amounts[0] == Decimal("1000.00")
    assert report.income_rows[0].amounts[1] == Decimal("0.00")
    assert report.income_rows[0].amounts[2] == Decimal("500.00")
    assert report.income_rows[0].total == Decimal("1500.00")
    assert report.expense_rows[0].amounts[1] == Decimal("300.00")
    assert report.month_income_totals[0] == Decimal("1000.00")
    assert report.month_expense_totals[1] == Decimal("300.00")
    assert report.month_net_totals[0] == Decimal("1000.00")
    assert report.month_net_totals[1] == Decimal("-300.00")
    assert report.total_income == Decimal("1500.00")
    assert report.total_expenses == Decimal("300.00")
    assert report.net_result == Decimal("1200.00")


def test_unknown_project_is_labelled_removed():
    lines = assemble_workflow_ledgers(
        [_ledger(1, "Sales", "income")],
        {1: [Decimal("40"), 1]},
        {},
    )
    report = assemble_project_pl(lines, {(1, 7): [Decimal("40"), 1]}, {}, {})
    assert report.projects[0].name == "Removed project"
    assert report.projects[0].project_id == 7
    assert report.income_rows[0].amounts == [Decimal("40.00")]
