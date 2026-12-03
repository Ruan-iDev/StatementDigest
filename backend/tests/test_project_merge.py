"""Merging project files keeps captured lines, and a group is only a label."""

from datetime import datetime
from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import UserProfile
from app.modules.cabinet.models import CabinetJob
from app.modules.practice.models import (
    PracticeCostingSheet,
    PracticeDocument,
    PracticeEntry,
    PracticeExpense,
    PracticeLedger,
    PracticeParty,
    PracticeProject,
    PracticeProjectBudget,
    PracticeProjectBudgetLine,
    PracticeProjectGroup,
    PracticeProjectRawCostLine,
    PracticeSettings,
    PracticeTravel,
    PracticeWage,
)
from app.modules.practice.project_groups import (
    create_group,
    delete_group,
    merge_projects,
)
from app.modules.practice.schemas import ProjectGroupCreate, ProjectMerge


def _db():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(
        bind=engine,
        tables=[
            UserProfile.__table__,
            PracticeSettings.__table__,
            PracticeParty.__table__,
            PracticeLedger.__table__,
            PracticeProjectGroup.__table__,
            PracticeProject.__table__,
            PracticeEntry.__table__,
            PracticeExpense.__table__,
            PracticeTravel.__table__,
            PracticeWage.__table__,
            PracticeDocument.__table__,
            PracticeCostingSheet.__table__,
            PracticeProjectBudget.__table__,
            PracticeProjectBudgetLine.__table__,
            PracticeProjectRawCostLine.__table__,
            CabinetJob.__table__,
        ],
    )
    db = sessionmaker(bind=engine, autoflush=False)()
    profile = UserProfile(name="Workshop")
    db.add(profile)
    db.flush()
    ledger = PracticeLedger(user_profile_id=profile.id, name="Consumables", type="expense")
    client = PracticeParty(
        user_profile_id=profile.id,
        kind="client",
        party_type="business",
        name="Duiker",
    )
    db.add_all([ledger, client])
    db.flush()
    keep = PracticeProject(
        user_profile_id=profile.id,
        name="Shopfront",
        reference="JOB-1",
        status="open",
        summary="Keep notes",
        checklist_json=[{"id": "a", "text": "Measure", "done": False}],
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    other = PracticeProject(
        user_profile_id=profile.id,
        client_id=client.id,
        name="Shopfront copy",
        reference="JOB-1b",
        status="open",
        summary="Copy notes",
        checklist_json=[{"id": "b", "text": "Order glass", "done": True}],
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add_all([keep, other])
    db.flush()
    db.add(
        PracticeExpense(
            user_profile_id=profile.id,
            project_id=other.id,
            ledger_id=ledger.id,
            description="Paint",
            amount=Decimal("70.00"),
            quantity=Decimal("1.00"),
            created_at=datetime.utcnow(),
        )
    )
    db.add(
        PracticeEntry(
            user_profile_id=profile.id,
            project_id=other.id,
            entry_type="status",
            title="Project opened",
            created_at=datetime.utcnow(),
        )
    )
    db.add(
        PracticeProjectBudget(
            user_profile_id=profile.id,
            project_id=keep.id,
            income_source="manual",
            quoted_amount=Decimal("1000.00"),
        )
    )
    db.add(
        PracticeProjectBudgetLine(
            user_profile_id=profile.id,
            project_id=other.id,
            sort_order=1,
            description="Glass",
            quantity=Decimal("2.00"),
            value=Decimal("50.00"),
            created_at=datetime.utcnow(),
        )
    )
    db.add(
        PracticeProjectRawCostLine(
            user_profile_id=profile.id,
            project_id=other.id,
            sort_order=0,
            description="Hardware",
            is_heading=True,
            supplier_cost=Decimal("0.00"),
            quantity=Decimal("0.00"),
            markup_percent=Decimal("0.00"),
            created_at=datetime.utcnow(),
        )
    )
    db.add(
        PracticeProjectRawCostLine(
            user_profile_id=profile.id,
            project_id=other.id,
            sort_order=1,
            description="Channel",
            group_label="Hardware",
            supplier_cost=Decimal("65.00"),
            quantity=Decimal("2.00"),
            markup_percent=Decimal("30.00"),
            created_at=datetime.utcnow(),
        )
    )
    db.add(
        PracticeProjectRawCostLine(
            user_profile_id=profile.id,
            project_id=other.id,
            sort_order=2,
            description="Labour",
            section="share",
            supplier_cost=Decimal("0.00"),
            quantity=Decimal("0.00"),
            markup_percent=Decimal("40.00"),
            created_at=datetime.utcnow(),
        )
    )
    db.add(
        CabinetJob(
            user_profile_id=profile.id,
            number="J-9",
            party_id=client.id,
            project_id=other.id,
            created_at=datetime.utcnow(),
            updated_at=datetime.utcnow(),
        )
    )
    db.commit()
    return db, profile, keep, other


def test_merge_moves_captured_lines_into_the_kept_file():
    db, profile, keep, other = _db()
    merge_projects(db, profile.id, ProjectMerge(keep_id=keep.id, merge_ids=[other.id]))
    assert db.get(PracticeProject, other.id) is None
    saved = db.get(PracticeProject, keep.id)
    assert saved.name == "Shopfront"
    assert saved.client_id is not None
    assert "Keep notes" in saved.summary
    assert "Copy notes" in saved.summary
    texts = [item["text"] for item in saved.checklist_json]
    assert texts == ["Measure", "Order glass"]
    expense = db.query(PracticeExpense).one()
    assert expense.project_id == keep.id
    assert expense.description == "Paint"
    opened = db.query(PracticeEntry).filter(PracticeEntry.title == "Merged from Shopfront copy").one()
    assert opened.project_id == keep.id
    line = db.query(PracticeProjectBudgetLine).one()
    assert line.project_id == keep.id
    budget = db.query(PracticeProjectBudget).one()
    assert budget.project_id == keep.id
    assert budget.quoted_amount == Decimal("1000.00")
    job = db.query(CabinetJob).one()
    assert job.project_id == keep.id
    raw = db.query(PracticeProjectRawCostLine).order_by(PracticeProjectRawCostLine.sort_order.asc()).all()
    assert [line.project_id for line in raw] == [keep.id, keep.id, keep.id]
    assert [line.description for line in raw] == ["Hardware", "Channel", "Labour"]
    assert raw[-1].section == "share"


def test_merge_rejects_a_single_file():
    db, profile, keep, _other = _db()
    with pytest.raises(HTTPException) as caught:
        merge_projects(db, profile.id, ProjectMerge(keep_id=keep.id, merge_ids=[keep.id]))
    assert caught.value.status_code == 400
    assert db.query(PracticeProject).count() == 2


def test_delete_group_keeps_the_project_files():
    db, profile, keep, _other = _db()
    group = create_group(db, profile.id, ProjectGroupCreate(name="Duiker Construction"))
    keep.group_id = group.id
    db.commit()
    delete_group(db, profile.id, group.id)
    assert db.query(PracticeProjectGroup).count() == 0
    assert db.get(PracticeProject, keep.id).group_id is None
    assert db.query(PracticeProject).count() == 2
