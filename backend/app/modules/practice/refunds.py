"""Refund flags shared by expenses, wages, and traveling."""

from __future__ import annotations

from datetime import date
from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.modules.practice.models import PracticeStaff

REFUND_TOUCH = ("is_refund", "refund_paid", "refund_paid_on")


def resolve_refund(
    *,
    is_refund: bool,
    staff_id: int | None,
    refund_paid: bool,
    refund_paid_on: date | None,
    clear_staff: bool,
) -> dict[str, Any]:
    """Columns to store. Expenses drop staff_id when the line is not a refund."""
    if not is_refund:
        return {
            "is_refund": False,
            "staff_id": None if clear_staff else staff_id,
            "refund_paid": False,
            "refund_paid_on": None,
        }
    if not staff_id:
        raise HTTPException(400, "A refund needs a staff member")
    paid_on = refund_paid_on if refund_paid else None
    if refund_paid and paid_on is None:
        paid_on = date.today()
    return {
        "is_refund": True,
        "staff_id": staff_id,
        "refund_paid": bool(refund_paid),
        "refund_paid_on": paid_on,
    }


def wage_refund_staff_id(is_refund: bool, refund_staff_id: int | None) -> int | None:
    """Who is owed a wage refund. The wage itself stays on the wage earner's staff_id."""
    if not is_refund:
        return None
    if not refund_staff_id:
        raise HTTPException(400, "Pick who this wage is refunded to")
    return int(refund_staff_id)


def assert_refund_staff(db: Session, profile_id: int, staff_id: int | None) -> int:
    if not staff_id:
        raise HTTPException(400, "A refund needs a staff member")
    staff = (
        db.query(PracticeStaff)
        .filter(PracticeStaff.id == staff_id, PracticeStaff.user_profile_id == profile_id)
        .first()
    )
    if not staff:
        raise HTTPException(404, "Staff member not found")
    if staff.is_archived:
        raise HTTPException(400, "This staff member is archived")
    return staff.id


def merge_refund(
    existing: Any,
    data: dict,
    *,
    clear_staff: bool,
    db: Session | None = None,
    profile_id: int | None = None,
) -> dict[str, Any]:
    """Fold a partial update into refund columns. Leave wages/travel staff_id alone."""
    if not any(key in data for key in REFUND_TOUCH):
        return {}
    is_refund = bool(data["is_refund"]) if "is_refund" in data else bool(getattr(existing, "is_refund", False))
    staff_id = data["staff_id"] if "staff_id" in data else getattr(existing, "staff_id", None)
    refund_paid = (
        bool(data["refund_paid"]) if "refund_paid" in data else bool(getattr(existing, "refund_paid", False))
    )
    refund_paid_on = (
        data["refund_paid_on"] if "refund_paid_on" in data else getattr(existing, "refund_paid_on", None)
    )
    resolved = resolve_refund(
        is_refund=is_refund,
        staff_id=staff_id,
        refund_paid=refund_paid,
        refund_paid_on=refund_paid_on,
        clear_staff=clear_staff,
    )
    if resolved["is_refund"] and db is not None and profile_id is not None:
        resolved["staff_id"] = assert_refund_staff(db, profile_id, resolved["staff_id"])
    if not clear_staff:
        resolved.pop("staff_id", None)
    return resolved
