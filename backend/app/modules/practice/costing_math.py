"""Project costing sheet arithmetic.

A line is raw cost plus a markup. Total is what you would charge.
Profit is the markup amount. Groups add those two figures up.
"""

from __future__ import annotations

from decimal import Decimal, ROUND_HALF_UP

from app.services.money import TWOPLACES, to_decimal


def clean_group_label(value: str | None) -> str | None:
    raw = " ".join((value or "").split())
    return raw or None


PINNED_LISTS = ("Labour", "Traveling")


def is_pinned_type(line_type: str | None) -> bool:
    """Labour and Traveling always close the sheet, in that order."""
    return (line_type or "").strip().casefold() in {name.casefold() for name in PINNED_LISTS}


def pinned_rank(label: str | None) -> int | None:
    key = (label or "").strip().casefold()
    for index, name in enumerate(PINNED_LISTS):
        if key == name.casefold():
            return index
    return None


def clean_rate_mode(line_type: str | None, value: str | None) -> str | None:
    """Only a labour line can take its rate from the rest of the sheet."""
    if (line_type or "").strip().casefold() != "labour":
        return None
    if (value or "").strip().casefold() == "project":
        return "project"
    return "custom"


def line_list_label(auto_group: bool, line_type: str | None, group_label: str | None) -> str:
    """Where a line sits on the sheet.

    Automatic lines share a list with their type. A line that was dragged
    onto another list stays on that list.
    """
    kind = " ".join((line_type or "").split()) or "Material"
    if is_pinned_type(kind) or auto_group:
        return kind
    return clean_group_label(group_label) or kind


def match_group_label(value: str | None, existing: list[str]) -> str | None:
    """Blank clears the group. The same words, ignoring case, join that group."""
    raw = clean_group_label(value)
    if raw is None:
        return None
    for name in existing:
        if name.casefold() == raw.casefold():
            return name
    return raw


def line_figures(quantity, rate, markup_percent) -> tuple[Decimal, Decimal, Decimal]:
    """Return cost, total, and profit.

    Total is cost times (1 + markup/100). Profit is total minus cost.
    One at R100 with 40% markup is R140 total and R40 profit.
    """
    qty = to_decimal(quantity)
    unit = to_decimal(rate)
    markup = to_decimal(markup_percent)
    if qty < 0:
        raise ValueError("Quantity cannot be negative")
    if unit < 0:
        raise ValueError("Rate cannot be negative")
    if markup < Decimal("-100"):
        raise ValueError("Markup cannot be below -100%")
    cost = (qty * unit).quantize(TWOPLACES, rounding=ROUND_HALF_UP)
    total = (cost * (Decimal("1") + (markup / Decimal("100")))).quantize(
        TWOPLACES, rounding=ROUND_HALF_UP
    )
    profit = (total - cost).quantize(TWOPLACES, rounding=ROUND_HALF_UP)
    return cost, total, profit


def jobcard_description(number: str | None, reference: str | None) -> str:
    num = " ".join((number or "").split())
    ref = " ".join((reference or "").split())
    if num and ref:
        return f"{num} · {ref}"
    return ref or num or "Jobcard"
