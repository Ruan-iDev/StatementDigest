"""Per-workspace Flow module switches.

Quotes, invoices, and projects are part of Work Flow. They are not separate switches.
"""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.modules.practice.models import PracticeSettings

FeatureName = str

# Older call sites still name quotes, invoices, and projects. Those belong to Work Flow.
_FEATURE_ATTR = {
    "quotes": "work_flow_enabled",
    "invoices": "work_flow_enabled",
    "projects": "work_flow_enabled",
}


def get_or_create_settings(db: Session, profile_id: int) -> PracticeSettings:
    row = (
        db.query(PracticeSettings)
        .filter(PracticeSettings.user_profile_id == profile_id)
        .first()
    )
    if row:
        return row
    row = PracticeSettings(
        user_profile_id=profile_id,
        quotes_enabled=True,
        invoices_enabled=True,
        projects_enabled=True,
        ledger_flow_enabled=True,
        work_flow_enabled=True,
        cabinet_flow_enabled=True,
        stone_flow_enabled=True,
        vat_enabled=False,
        vat_rate=Decimal("15"),
        updated_at=datetime.utcnow(),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def is_enabled(db: Session, profile_id: int, feature: FeatureName) -> bool:
    attr = _FEATURE_ATTR.get(feature)
    if not attr:
        return False
    return bool(getattr(get_or_create_settings(db, profile_id), attr))


def require_feature(db: Session, profile_id: int, feature: FeatureName) -> None:
    if is_enabled(db, profile_id, feature):
        return
    raise HTTPException(
        403,
        "Work Flow is switched off for this workspace. Turn it on in Settings → Modules.",
    )
