"""Refund flag rules for expenses, wages, and traveling."""

from datetime import date
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.modules.practice.refunds import merge_refund, resolve_refund, wage_refund_staff_id


def test_refund_off_clears_paid_and_drops_expense_staff():
    out = resolve_refund(
        is_refund=False,
        staff_id=4,
        refund_paid=True,
        refund_paid_on=date(2026, 1, 1),
        clear_staff=True,
    )
    assert out == {
        "is_refund": False,
        "staff_id": None,
        "refund_paid": False,
        "refund_paid_on": None,
    }


def test_refund_off_keeps_wage_staff():
    out = resolve_refund(
        is_refund=False,
        staff_id=4,
        refund_paid=True,
        refund_paid_on=date(2026, 1, 1),
        clear_staff=False,
    )
    assert out["staff_id"] == 4
    assert out["is_refund"] is False
    assert out["refund_paid"] is False
    assert out["refund_paid_on"] is None


def test_refund_requires_a_staff_member():
    with pytest.raises(HTTPException) as caught:
        resolve_refund(
            is_refund=True,
            staff_id=None,
            refund_paid=False,
            refund_paid_on=None,
            clear_staff=True,
        )
    assert caught.value.status_code == 400


def test_marking_paid_without_a_date_uses_today():
    out = resolve_refund(
        is_refund=True,
        staff_id=2,
        refund_paid=True,
        refund_paid_on=None,
        clear_staff=False,
    )
    assert out["refund_paid"] is True
    assert out["refund_paid_on"] == date.today()


def test_unticking_paid_clears_the_date():
    out = resolve_refund(
        is_refund=True,
        staff_id=2,
        refund_paid=False,
        refund_paid_on=date(2026, 3, 2),
        clear_staff=False,
    )
    assert out["refund_paid"] is False
    assert out["refund_paid_on"] is None


def test_paid_patch_keeps_an_existing_refund():
    existing = SimpleNamespace(
        is_refund=True,
        staff_id=9,
        refund_paid=False,
        refund_paid_on=None,
    )
    out = merge_refund(existing, {"refund_paid": True, "refund_paid_on": date(2026, 4, 1)}, clear_staff=False)
    assert "staff_id" not in out
    assert out["is_refund"] is True
    assert out["refund_paid"] is True
    assert out["refund_paid_on"] == date(2026, 4, 1)


def test_wage_refund_can_be_owed_to_someone_else():
    assert wage_refund_staff_id(True, 8) == 8
    assert wage_refund_staff_id(False, 8) is None
    with pytest.raises(HTTPException):
        wage_refund_staff_id(True, None)


def test_unrelated_wage_edit_does_not_touch_refund_flags():
    existing = SimpleNamespace(is_refund=True, staff_id=9, refund_paid=False, refund_paid_on=None)
    assert merge_refund(existing, {"amount": "100.00", "staff_id": 9}, clear_staff=False) == {}
