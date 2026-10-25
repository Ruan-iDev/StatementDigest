"""Part payments leave an invoice open until the linked receipts cover it."""

from decimal import Decimal

import pytest
from fastapi import HTTPException

from app.modules.practice.commerce import (
    allocate_invoice_credits,
    filter_payment_invoice_ids,
    invoice_is_settled,
)


def test_part_payment_does_not_settle_the_invoice():
    credits = allocate_invoice_credits(
        {1: Decimal("9419.68")},
        [(Decimal("1883.94"), [1])],
    )
    assert credits[1] == Decimal("1883.94")
    assert not invoice_is_settled(Decimal("9419.68"), credits[1])


def test_second_part_payment_settles_the_invoice():
    credits = allocate_invoice_credits(
        {1: Decimal("9419.68")},
        [(Decimal("1883.94"), [1]), (Decimal("7535.74"), [1])],
    )
    assert credits[1] == Decimal("9419.68")
    assert invoice_is_settled(Decimal("9419.68"), credits[1])


def test_one_receipt_fills_invoices_in_list_order():
    credits = allocate_invoice_credits(
        {36: Decimal("9205.71"), 35: Decimal("3626.27")},
        [(Decimal("12831.98"), [36, 35])],
    )
    assert credits[36] == Decimal("9205.71")
    assert credits[35] == Decimal("3626.27")
    assert invoice_is_settled(Decimal("9205.71"), credits[36])
    assert invoice_is_settled(Decimal("3626.27"), credits[35])


def test_short_receipt_leaves_the_later_invoice_untouched():
    credits = allocate_invoice_credits(
        {1: Decimal("100.00"), 2: Decimal("80.00")},
        [(Decimal("40.00"), [1, 2])],
    )
    assert credits[1] == Decimal("40.00")
    assert credits[2] == Decimal("0.00")
    assert not invoice_is_settled(Decimal("100.00"), credits[1])


def test_overpay_on_one_invoice_does_not_spill_onto_another():
    credits = allocate_invoice_credits(
        {1: Decimal("100.00"), 2: Decimal("50.00")},
        [(Decimal("130.00"), [1])],
    )
    assert credits[1] == Decimal("130.00")
    assert credits[2] == Decimal("0.00")
    assert invoice_is_settled(Decimal("100.00"), credits[1])


def test_zero_receipt_does_not_settle():
    assert not invoice_is_settled(Decimal("0.00"), Decimal("0.00"))
    assert not invoice_is_settled(Decimal("10.00"), Decimal("0.00"))


def test_new_receipt_can_only_name_invoices_on_the_file():
    assert filter_payment_invoice_ids([2, 2], on_project={2}, already_linked=set()) == [2]
    with pytest.raises(HTTPException):
        filter_payment_invoice_ids([9], on_project={2}, already_linked=set())


def test_editing_a_receipt_keeps_an_invoice_delinked_from_the_file():
    assert filter_payment_invoice_ids([9, 2], on_project={2}, already_linked={9}) == [9, 2]
