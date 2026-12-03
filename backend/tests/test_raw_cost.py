"""Raw cost lines on a project: supplier cost, markup, profit, and a heading summary."""

from datetime import datetime
from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import UserProfile
from app.modules.practice.models import PracticeProject, PracticeProjectRawCostLine, PracticeSettings
from app.modules.practice.raw_cost import get_project_raw_cost, line_money, replace_project_raw_cost, share_money
from app.modules.practice.schemas import RawCostLineIn, RawCostReplace


def _db():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(
        bind=engine,
        tables=[
            UserProfile.__table__,
            PracticeSettings.__table__,
            PracticeProject.__table__,
            PracticeProjectRawCostLine.__table__,
        ],
    )
    db = sessionmaker(bind=engine)()
    profile = UserProfile(name="Workshop")
    db.add(profile)
    db.flush()
    project = PracticeProject(
        user_profile_id=profile.id,
        name="Feature wall",
        reference="PROJ-0023",
        status="open",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add(project)
    db.commit()
    return db, profile, project


def test_share_money_is_a_percent_of_the_cost():
    assert share_money(Decimal("1000"), Decimal("40")) == Decimal("400.00")
    assert share_money(Decimal("1000.00"), Decimal("40")) != Decimal("1400.00")
    assert share_money(Decimal("1820.00"), Decimal("10")) == Decimal("182.00")


def test_labour_is_a_percent_of_the_materials_cost():
    db, profile, project = _db()
    saved = replace_project_raw_cost(
        project.id,
        RawCostReplace(
            lines=[
                RawCostLineIn(description="Hardware", is_heading=True),
                RawCostLineIn(
                    description="Channel",
                    supplier_cost=Decimal("1000"),
                    quantity=Decimal("1"),
                    markup_percent=Decimal("30"),
                    group_label="Hardware",
                ),
                RawCostLineIn(description="Labour", markup_percent=Decimal("40"), section="share"),
                RawCostLineIn(description="Consumables", markup_percent=Decimal("10"), section="share"),
            ]
        ),
        db,
        profile.id,
    )
    labour = saved.lines[-2]
    consumables = saved.lines[-1]
    assert labour.section == "share"
    assert labour.line_total == Decimal("400.00")
    assert labour.profit == Decimal("400.00")
    assert labour.total_cost == Decimal("0.00")
    assert consumables.line_total == Decimal("100.00")
    assert saved.materials_cost == Decimal("1000.00")
    assert saved.total_cost == Decimal("1000.00")
    assert saved.line_total == Decimal("1300.00") + Decimal("400.00") + Decimal("100.00")
    assert saved.profit == Decimal("300.00") + Decimal("400.00") + Decimal("100.00")
    assert saved.headings[0].line_total == Decimal("1300.00")
    assert saved.headings[0].profit == Decimal("300.00")

    again = get_project_raw_cost(project.id, db, profile.id)
    assert [line.description for line in again.lines] == ["Hardware", "Channel", "Labour", "Consumables"]
    assert again.lines[-2].line_total == Decimal("400.00")


def test_negative_share_percent_is_rejected():
    db, profile, project = _db()
    with pytest.raises(HTTPException) as caught:
        replace_project_raw_cost(
            project.id,
            RawCostReplace(lines=[RawCostLineIn(description="Labour", markup_percent=Decimal("-5"), section="share")]),
            db,
            profile.id,
        )
    assert caught.value.status_code == 400


def test_line_money_adds_markup_and_profit():
    cost, total, profit = line_money(Decimal("65"), Decimal("20"), Decimal("30"))
    assert cost == Decimal("1300.00")
    assert total == Decimal("1690.00")
    assert profit == Decimal("390.00")
    cost, total, profit = line_money(Decimal("13238.33"), Decimal("1"), Decimal("20"))
    assert cost == Decimal("13238.33")
    assert total == Decimal("15886.00")
    assert profit == Decimal("2647.67")


def test_headings_sum_their_lines_and_skip_the_heading_row():
    db, profile, project = _db()
    saved = replace_project_raw_cost(
        project.id,
        RawCostReplace(
            lines=[
                RawCostLineIn(description="  Hardware  ", is_heading=True),
                RawCostLineIn(
                    description="LED channel",
                    supplier_cost=Decimal("65"),
                    quantity=Decimal("20"),
                    markup_percent=Decimal("30"),
                    group_label="Hardware",
                ),
                RawCostLineIn(
                    description="Silicon",
                    supplier_cost=Decimal("80"),
                    quantity=Decimal("4"),
                    markup_percent=Decimal("30"),
                    group_label="hardware",
                ),
                RawCostLineIn(description="Glass", is_heading=True),
                RawCostLineIn(
                    description="Mirror",
                    supplier_cost=Decimal("100"),
                    quantity=Decimal("2"),
                    markup_percent=Decimal("40"),
                    group_label="Glass",
                ),
            ]
        ),
        db,
        profile.id,
    )
    assert saved.lines[0].is_heading is True
    assert saved.lines[0].line_total == Decimal("0.00")
    assert saved.lines[1].total_cost == Decimal("1300.00")
    assert saved.lines[1].profit == Decimal("390.00")
    assert saved.lines[2].group_label == "Hardware"
    assert [heading.name for heading in saved.headings] == ["Hardware", "Glass"]
    assert saved.headings[0].total_cost == Decimal("1620.00")
    assert saved.headings[0].line_total == Decimal("2106.00")
    assert saved.headings[0].profit == Decimal("486.00")
    assert saved.headings[1].total_cost == Decimal("200.00")
    assert saved.headings[1].line_total == Decimal("280.00")
    assert saved.total_cost == Decimal("1820.00")
    assert saved.line_total == Decimal("2386.00")
    assert saved.profit == Decimal("566.00")

    again = get_project_raw_cost(project.id, db, profile.id)
    assert [line.description for line in again.lines] == ["Hardware", "LED channel", "Silicon", "Glass", "Mirror"]
    assert again.profit == Decimal("566.00")


def test_replacing_the_sheet_drops_removed_lines():
    db, profile, project = _db()
    replace_project_raw_cost(
        project.id,
        RawCostReplace(
            lines=[
                RawCostLineIn(description="Keep", supplier_cost=Decimal("10"), quantity=Decimal("1"), markup_percent=Decimal("0")),
                RawCostLineIn(description="Drop", supplier_cost=Decimal("5"), quantity=Decimal("1"), markup_percent=Decimal("0")),
            ]
        ),
        db,
        profile.id,
    )
    saved = replace_project_raw_cost(
        project.id,
        RawCostReplace(
            lines=[RawCostLineIn(description="Keep", supplier_cost=Decimal("10"), quantity=Decimal("2"), markup_percent=Decimal("10"))]
        ),
        db,
        profile.id,
    )
    assert [line.description for line in saved.lines] == ["Keep"]
    assert saved.total_cost == Decimal("20.00")
    assert saved.line_total == Decimal("22.00")
    assert saved.profit == Decimal("2.00")
    assert db.query(PracticeProjectRawCostLine).count() == 1


def test_negative_supplier_cost_is_rejected():
    db, profile, project = _db()
    with pytest.raises(HTTPException) as caught:
        replace_project_raw_cost(
            project.id,
            RawCostReplace(
                lines=[RawCostLineIn(description="Timber", supplier_cost=Decimal("-1"), quantity=Decimal("1"))]
            ),
            db,
            profile.id,
        )
    assert caught.value.status_code == 400
    assert get_project_raw_cost(project.id, db, profile.id).lines == []


def test_another_profile_cannot_read_the_sheet():
    db, profile, project = _db()
    other = UserProfile(name="Other shop")
    db.add(other)
    db.commit()
    replace_project_raw_cost(
        project.id,
        RawCostReplace(lines=[RawCostLineIn(description="Timber", supplier_cost=Decimal("10"), quantity=Decimal("1"))]),
        db,
        profile.id,
    )
    with pytest.raises(HTTPException) as caught:
        get_project_raw_cost(project.id, db, other.id)
    assert caught.value.status_code == 404
