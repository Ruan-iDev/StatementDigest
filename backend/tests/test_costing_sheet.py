"""Project costing sheets: markup arithmetic, groups, jobcards, and the printed PDF."""

from datetime import datetime
from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import UserProfile
from app.modules.cabinet.models import CabinetJob, CabinetJobLine
from app.modules.practice.costing import (
    add_costing_jobcard,
    costing_sheet_pdf,
    create_costing_sheet,
    update_costing_sheet,
)
from app.modules.practice.costing_math import (
    jobcard_description,
    line_figures,
    line_list_label,
    match_group_label,
)
from app.modules.practice.models import (
    PracticeCostingLine,
    PracticeCostingSheet,
    PracticeEntry,
    PracticeParty,
    PracticeProject,
    PracticeSettings,
)
from app.modules.practice.schemas import CostingCreate, CostingJobIn, CostingLineIn, CostingSheetOut, CostingUpdate


def test_markup_turns_cost_into_total_and_profit():
    cost, total, profit = line_figures(1, 100, 40)
    assert cost == Decimal("100.00")
    assert total == Decimal("140.00")
    assert profit == Decimal("40.00")


def test_quantity_repeats_the_rate_before_markup():
    cost, total, profit = line_figures(2, Decimal("100"), Decimal("40"))
    assert cost == Decimal("200.00")
    assert total == Decimal("280.00")
    assert profit == Decimal("80.00")


def test_zero_markup_has_no_profit():
    cost, total, profit = line_figures("3", "10.00", 0)
    assert cost == total == Decimal("30.00")
    assert profit == Decimal("0.00")


def test_negative_quantity_is_rejected():
    with pytest.raises(ValueError):
        line_figures(-1, 10, 0)


def test_auto_lines_share_their_type_and_a_moved_line_stays_put():
    assert line_list_label(True, "Material", None) == "Material"
    assert line_list_label(True, "Glass", "Hardware") == "Glass"
    assert line_list_label(False, "Glass", "Hardware") == "Hardware"
    db, profile, project, job = _db()
    created = create_costing_sheet(project.id, CostingCreate(title="Shopfront cost"), db, profile.id)
    saved = update_costing_sheet(
        created.id,
        CostingUpdate(
            lines=[
                CostingLineIn(
                    line_type="Material",
                    description="Timber",
                    quantity=Decimal("1"),
                    rate=Decimal("100"),
                    markup_percent=Decimal("0"),
                ),
                CostingLineIn(
                    line_type="Hardware",
                    description="Hinge",
                    quantity=Decimal("1"),
                    rate=Decimal("10"),
                    markup_percent=Decimal("0"),
                ),
                CostingLineIn(
                    line_type="Material",
                    description="Edging",
                    quantity=Decimal("1"),
                    rate=Decimal("20"),
                    markup_percent=Decimal("0"),
                ),
            ]
        ),
        db,
        profile.id,
    )
    assert [group.label for group in saved.groups] == ["Material", "Hardware"]
    material = next(group for group in saved.groups if group.label == "Material")
    assert material.total == Decimal("120.00")
    moved = update_costing_sheet(
        created.id,
        CostingUpdate(
            lines=[
                CostingLineIn(
                    line_type=line.line_type,
                    description=line.description,
                    quantity=line.quantity,
                    rate=line.rate,
                    markup_percent=line.markup_percent,
                    auto_group=line.description != "Edging",
                    group_label="Hardware" if line.description == "Edging" else None,
                )
                for line in saved.lines
            ]
        ),
        db,
        profile.id,
    )
    edging = next(line for line in moved.lines if line.description == "Edging")
    timber = next(line for line in moved.lines if line.description == "Timber")
    assert edging.auto_group is False
    assert timber.auto_group is True
    hardware = next(group for group in moved.groups if group.label == "Hardware")
    assert hardware.total == Decimal("30.00")
    assert next(group for group in moved.groups if group.label == "Material").total == Decimal("100.00")
    with_job = add_costing_jobcard(created.id, CostingJobIn(job_id=job.id), db, profile.id)
    still = next(line for line in with_job.lines if line.description == "Edging")
    assert still.auto_group is False
    assert still.group_label == "Hardware"


def test_labour_uses_project_cost_and_closes_the_sheet_with_traveling():
    db, profile, project, _job = _db()
    created = create_costing_sheet(project.id, CostingCreate(title="Shopfront cost"), db, profile.id)
    saved = update_costing_sheet(
        created.id,
        CostingUpdate(
            lines=[
                CostingLineIn(
                    line_type="Labour",
                    description="Install",
                    quantity=Decimal("4"),
                    rate=Decimal("1"),
                    markup_percent=Decimal("10"),
                    rate_mode="project",
                    auto_group=False,
                    group_label="Kitchen",
                ),
                CostingLineIn(
                    line_type="Material",
                    description="Board",
                    quantity=Decimal("2"),
                    rate=Decimal("100"),
                    markup_percent=Decimal("0"),
                ),
                CostingLineIn(
                    line_type="Traveling",
                    description="Site",
                    quantity=Decimal("1"),
                    rate=Decimal("40"),
                    markup_percent=Decimal("0"),
                ),
                CostingLineIn(
                    line_type="Hardware",
                    description="Hinge",
                    quantity=Decimal("1"),
                    rate=Decimal("50"),
                    markup_percent=Decimal("40"),
                ),
            ]
        ),
        db,
        profile.id,
    )
    assert [group.label for group in saved.groups] == ["Material", "Hardware", "Labour", "Traveling"]
    labour = next(line for line in saved.lines if line.line_type == "Labour")
    assert labour.rate == Decimal("250.00")
    assert labour.quantity == Decimal("1.00")
    assert labour.total == Decimal("275.00")
    assert labour.profit == Decimal("0.00")
    assert labour.rate_mode == "project"
    assert labour.auto_group is True
    assert labour.group_label is None
    travel = next(line for line in saved.lines if line.line_type == "Traveling")
    assert travel.profit == Decimal("0.00")
    assert travel.total == Decimal("40.00")
    assert saved.profit == Decimal("20.00")
    assert saved.total == Decimal("585.00")


def test_group_labels_join_when_the_words_match():
    assert match_group_label("  material ", ["Material"]) == "Material"
    assert match_group_label("   ", ["Material"]) is None
    assert match_group_label("Labour", ["Material"]) == "Labour"


def test_description_keeps_line_breaks():
    db, profile, project, _job = _db()
    created = create_costing_sheet(project.id, CostingCreate(title="Shopfront cost"), db, profile.id)
    text = "Board Mart 16mm white\nCut to size\nEdging both long sides"
    saved = update_costing_sheet(
        created.id,
        CostingUpdate(
            lines=[
                CostingLineIn(
                    line_type="Material",
                    description=text,
                    quantity=Decimal("1"),
                    rate=Decimal("100"),
                    markup_percent=Decimal("20"),
                )
            ]
        ),
        db,
        profile.id,
    )
    assert saved.lines[0].description == text
    longer = "Board Mart\n" + ("Cut to size and edge both long sides." * 12)
    assert len(longer) > 400
    held = update_costing_sheet(
        created.id,
        CostingUpdate(
            lines=[
                CostingLineIn(
                    line_type="Products",
                    description=longer,
                    quantity=Decimal("1"),
                    rate=Decimal("100"),
                    markup_percent=Decimal("20"),
                )
            ]
        ),
        db,
        profile.id,
    )
    assert held.lines[0].description == longer


def test_jobcard_description_keeps_the_number_and_the_reference():
    assert jobcard_description("JC-004", "Kitchen run") == "JC-004 · Kitchen run"
    assert jobcard_description("JC-004", "  ") == "JC-004"


def _db():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(
        bind=engine,
        tables=[
            UserProfile.__table__,
            PracticeParty.__table__,
            PracticeProject.__table__,
            PracticeSettings.__table__,
            PracticeCostingSheet.__table__,
            PracticeCostingLine.__table__,
            PracticeEntry.__table__,
            CabinetJob.__table__,
            CabinetJobLine.__table__,
        ],
    )
    db = sessionmaker(bind=engine)()
    profile = UserProfile(name="Workshop")
    db.add(profile)
    db.flush()
    client = PracticeParty(
        user_profile_id=profile.id,
        kind="client",
        party_type="business",
        name="Flavour Factory",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add(client)
    db.flush()
    project = PracticeProject(
        user_profile_id=profile.id,
        client_id=client.id,
        name="Shopfront",
        status="open",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add(project)
    db.flush()
    db.add(
        PracticeSettings(
            user_profile_id=profile.id,
            projects_enabled=True,
            quotes_enabled=True,
            invoices_enabled=True,
            vat_enabled=False,
            updated_at=datetime.utcnow(),
        )
    )
    job = CabinetJob(
        user_profile_id=profile.id,
        number="JC-004",
        party_id=client.id,
        project_id=project.id,
        job_reference="Kitchen run",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add(job)
    db.commit()
    return db, profile, project, job


def test_sheet_groups_total_and_profit_and_a_jobcard_stays_editable():
    db, profile, project, job = _db()
    created = create_costing_sheet(project.id, CostingCreate(title="Shopfront cost"), db, profile.id)
    assert created.number == "PCS-001"
    assert created.total == Decimal("0.00")
    entry = db.query(PracticeEntry).filter(PracticeEntry.costing_id == created.id).one()
    assert entry.entry_type == "costing"

    saved = update_costing_sheet(
        created.id,
        CostingUpdate(
            lines=[
                CostingLineIn(
                    line_type="Material",
                    description="Timber from Board Mart",
                    quantity=Decimal("1"),
                    rate=Decimal("100"),
                    markup_percent=Decimal("40"),
                    group_label="Material",
                ),
                CostingLineIn(
                    line_type="Material",
                    description="Edging",
                    quantity=Decimal("1"),
                    rate=Decimal("20"),
                    markup_percent=Decimal("40"),
                    group_label=" material ",
                ),
            ]
        ),
        db,
        profile.id,
    )
    assert [line.group_label for line in saved.lines] == ["Material", "Material"]
    material = next(group for group in saved.groups if group.label == "Material")
    assert material.total == Decimal("168.00")
    assert material.profit == Decimal("48.00")
    assert saved.total == Decimal("168.00")
    assert saved.profit == Decimal("48.00")
    db.refresh(entry)
    assert entry.amount == Decimal("168.00")
    assert entry.body == "Profit R 48.00"

    with_job = add_costing_jobcard(created.id, CostingJobIn(job_id=job.id), db, profile.id)
    job_line = next(line for line in with_job.lines if line.line_type == "JobCard")
    assert job_line.description == "JC-004 · Kitchen run"
    assert job_line.quantity == Decimal("1.00")
    assert job_line.rate == Decimal("0.00")
    assert job_line.markup_percent == Decimal("0.00")
    assert job_line.job_id == job.id

    repriced = update_costing_sheet(
        created.id,
        CostingUpdate(
            lines=[
                CostingLineIn(
                    line_type=line.line_type,
                    description=line.description,
                    quantity=Decimal("2") if line.job_id else line.quantity,
                    rate=Decimal("500") if line.job_id else line.rate,
                    markup_percent=Decimal("40") if line.job_id else line.markup_percent,
                    auto_group=not line.job_id,
                    group_label="Jobcards" if line.job_id else line.group_label,
                    job_id=line.job_id,
                    job_number=line.job_number,
                )
                for line in with_job.lines
            ]
        ),
        db,
        profile.id,
    )
    repeated = next(line for line in repriced.lines if line.job_id == job.id)
    assert repeated.cost == Decimal("1000.00")
    assert repeated.total == Decimal("1400.00")
    assert repeated.profit == Decimal("400.00")
    jobcards = next(group for group in repriced.groups if group.label == "Jobcards")
    assert jobcards.total == Decimal("1400.00")
    assert jobcards.profit == Decimal("400.00")

    with pytest.raises(HTTPException) as raised:
        add_costing_jobcard(created.id, CostingJobIn(job_id=job.id), db, profile.id)
    assert raised.value.status_code == 400

    profile.name = "Workshop"
    pdf = costing_sheet_pdf(created.id, db, profile)
    assert pdf.body.startswith(b"%PDF")


def test_pdf_of_a_grouped_sheet_is_a_pdf():
    sheet = CostingSheetOut(
        id=1,
        project_id=1,
        project_name="Shopfront",
        client_id=1,
        client_name="Flavour Factory",
        number="PCS-001",
        title="Shopfront cost",
        notes="Discuss with the shareholders.",
        occurred_on=None,
        lines=[],
        groups=[],
        cost=Decimal("0"),
        total=Decimal("0"),
        profit=Decimal("0"),
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    from app.modules.practice.costing_pdf import costing_pdf_bytes

    assert costing_pdf_bytes(sheet, company="Workshop").startswith(b"%PDF")
