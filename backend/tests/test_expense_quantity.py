"""Expense quantity times the price each is the line total."""

from decimal import Decimal

import pytest
from fastapi import HTTPException

from app.modules.practice.commerce import _quantity_label, expense_amounts


def test_quantity_times_each_is_the_line_total():
    qty, each, total = expense_amounts(4, Decimal("18.50"), None)
    assert qty == Decimal("4.00")
    assert each == Decimal("18.50")
    assert total == Decimal("74.00")


def test_amount_only_keeps_a_single_item():
    qty, each, total = expense_amounts(1, None, Decimal("42"))
    assert qty == Decimal("1.00")
    assert each == Decimal("42.00")
    assert total == Decimal("42.00")


def test_amount_only_derives_the_each_price():
    qty, each, total = expense_amounts(4, None, Decimal("80"))
    assert qty == Decimal("4.00")
    assert each == Decimal("20.00")
    assert total == Decimal("80.00")


def test_quantity_must_be_greater_than_zero():
    with pytest.raises(HTTPException):
        expense_amounts(0, Decimal("10"), None)


def test_negative_each_is_rejected():
    with pytest.raises(HTTPException):
        expense_amounts(2, Decimal("-1"), Decimal("10"))


def test_negative_total_is_rejected():
    with pytest.raises(HTTPException):
        expense_amounts(1, None, Decimal("-5"))


def test_quantity_label_hides_a_single_item():
    assert _quantity_label(1, Decimal("12")) is None
    assert _quantity_label(Decimal("4.00"), Decimal("18.5")) == "× 4 @ 18.50 each"
