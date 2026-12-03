"""Budget cost lines on a project: saved, replaced, and kept off other profiles."""

from datetime import datetime
from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import UserProfile
from app.modules.practice.budget import get_project_budget, line_total, replace_project_budget
from app.modules.practice.models import (
    PracticeProject,
    PracticeProjectBudget,
    PracticeProjectBudgetLine,
    PracticeSettings,
)
from app.modules.practice.schemas import BudgetLineIn, BudgetReplace


def _db():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(
        bind=engine,
        tables=[
            UserProfile.__table__,
            PracticeSettings.__table__,
            PracticeProject.__table__,
            PracticeProjectBudget.__table__,
            PracticeProjectBudgetLine.__table__,
        ],
    )
    db = sessionmaker(bind=engine)()
    profile = UserProfile(name="Workshop")
    db.add(profile)
    db.flush()
    project = PracticeProject(
        user_profile_id=profile.id,
        name="Shopfront",
        status="open",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add(project)
    db.commit()
    return db, profile, project


def test_line_total_is_quantity_times_value():
    assert line_total(Decimal("1.5"), Decimal("10.25")) == Decimal("15.38")
    assert line_total(Decimal("2"), Decimal("100")) == Decimal("200.00")


def test_budget_lines_save_and_sum():
    db, profile, project = _db()
    saved = replace_project_budget(
        project.id,
        BudgetReplace(
            lines=[
                BudgetLineIn(description="  Timber  ", quantity=Decimal("10"), value=Decimal("50")),
                BudgetLineIn(description="Labour", quantity=Decimal("1"), value=Decimal("800")),
            ]
        ),
        db,
        profile.id,
    )
    assert saved.project_id == project.id
    assert saved.lines[0].description == "Timber"
    assert saved.lines[0].section == "cost"
    assert saved.lines[0].line_total == Decimal("500.00")
    assert saved.projected_income == Decimal("0.00")
    assert saved.lines[1].line_total == Decimal("800.00")
    assert saved.projected_cost == Decimal("1300.00")

    again = get_project_budget(project.id, db, profile.id)
    assert [line.description for line in again.lines] == ["Timber", "Labour"]
    assert again.projected_cost == Decimal("1300.00")


def test_replacing_the_budget_drops_removed_lines():
    db, profile, project = _db()
    replace_project_budget(
        project.id,
        BudgetReplace(
            lines=[
                BudgetLineIn(description="Timber", quantity=Decimal("1"), value=Decimal("10")),
                BudgetLineIn(description="Glass", quantity=Decimal("1"), value=Decimal("20")),
            ]
        ),
        db,
        profile.id,
    )
    saved = replace_project_budget(
        project.id,
        BudgetReplace(lines=[BudgetLineIn(description="Glass", quantity=Decimal("2"), value=Decimal("20"))]),
        db,
        profile.id,
    )
    assert [line.description for line in saved.lines] == ["Glass"]
    assert saved.projected_cost == Decimal("40.00")
    assert get_project_budget(project.id, db, profile.id).projected_cost == Decimal("40.00")


def test_negative_quantity_is_rejected():
    db, profile, project = _db()
    with pytest.raises(HTTPException) as caught:
        replace_project_budget(
            project.id,
            BudgetReplace(lines=[BudgetLineIn(description="Timber", quantity=Decimal("-1"), value=Decimal("10"))]),
            db,
            profile.id,
        )
    assert caught.value.status_code == 400
    assert get_project_budget(project.id, db, profile.id).lines == []


def test_another_profile_cannot_read_the_budget():
    db, profile, project = _db()
    other = UserProfile(name="Other shop")
    db.add(other)
    db.commit()
    replace_project_budget(
        project.id,
        BudgetReplace(lines=[BudgetLineIn(description="Timber", quantity=Decimal("1"), value=Decimal("10"))]),
        db,
        profile.id,
    )
    with pytest.raises(HTTPException) as caught:
        get_project_budget(project.id, db, other.id)
    assert caught.value.status_code == 404


def test_group_label_is_kept_with_the_line():
    db, profile, project = _db()
    saved = replace_project_budget(
        project.id,
        BudgetReplace(
            lines=[
                BudgetLineIn(
                    description="Timber",
                    quantity=Decimal("2"),
                    value=Decimal("10"),
                    group_label="  Materials ",
                ),
                BudgetLineIn(
                    description="Screws",
                    quantity=Decimal("1"),
                    value=Decimal("5"),
                    group_label="materials",
                ),
                BudgetLineIn(description="Labour", quantity=Decimal("1"), value=Decimal("80"), group_label="  "),
            ]
        ),
        db,
        profile.id,
    )
    assert [line.group_label for line in saved.lines] == ["Materials", "Materials", None]
    again = get_project_budget(project.id, db, profile.id)
    assert [line.group_label for line in again.lines] == ["Materials", "Materials", None]


def test_quoted_amount_can_be_typed_or_left_to_the_quotes():
    db, profile, project = _db()
    fresh = get_project_budget(project.id, db, profile.id)
    assert fresh.income_source == "quotes"
    assert fresh.quoted_amount is None

    saved = replace_project_budget(
        project.id,
        BudgetReplace(
            lines=[BudgetLineIn(description="Timber", quantity=Decimal("1"), value=Decimal("10"))],
            income_source="manual",
            quoted_amount=Decimal("1500.5"),
        ),
        db,
        profile.id,
    )
    assert saved.income_source == "manual"
    assert saved.quoted_amount == Decimal("1500.50")
    assert saved.projected_cost == Decimal("10.00")

    again = get_project_budget(project.id, db, profile.id)
    assert again.income_source == "manual"
    assert again.quoted_amount == Decimal("1500.50")

    back = replace_project_budget(
        project.id,
        BudgetReplace(
            lines=[BudgetLineIn(description="Timber", quantity=Decimal("1"), value=Decimal("10"))],
            income_source="quotes",
            quoted_amount=Decimal("1500.50"),
        ),
        db,
        profile.id,
    )
    assert back.income_source == "quotes"
    assert back.quoted_amount == Decimal("1500.50")

    with pytest.raises(HTTPException) as caught:
        replace_project_budget(
            project.id,
            BudgetReplace(
                lines=[BudgetLineIn(description="Glass", quantity=Decimal("1"), value=Decimal("5"))],
                income_source="manual",
                quoted_amount=Decimal("-1"),
            ),
            db,
            profile.id,
        )
    assert caught.value.status_code == 400
    kept = get_project_budget(project.id, db, profile.id)
    assert [line.description for line in kept.lines] == ["Timber"]
    assert kept.quoted_amount == Decimal("1500.50")


def test_a_heading_is_not_part_of_the_projected_cost():
    db, profile, project = _db()
    saved = replace_project_budget(
        project.id,
        BudgetReplace(
            lines=[
                BudgetLineIn(
                    description="  Kitchen  ",
                    quantity=Decimal("9"),
                    value=Decimal("9"),
                    is_heading=True,
                ),
                BudgetLineIn(
                    description="Cabinets",
                    quantity=Decimal("2"),
                    value=Decimal("100"),
                    group_label="Kitchen",
                ),
                BudgetLineIn(
                    description="Handles",
                    quantity=Decimal("4"),
                    value=Decimal("10"),
                    group_label="kitchen",
                ),
                BudgetLineIn(description="Delivery", quantity=Decimal("1"), value=Decimal("50")),
            ]
        ),
        db,
        profile.id,
    )
    assert [(line.description, line.is_heading, line.group_label, line.line_total) for line in saved.lines] == [
        ("Kitchen", True, None, Decimal("0.00")),
        ("Cabinets", False, "Kitchen", Decimal("200.00")),
        ("Handles", False, "Kitchen", Decimal("40.00")),
        ("Delivery", False, None, Decimal("50.00")),
    ]
    assert saved.lines[0].quantity == Decimal("0.00")
    assert saved.lines[0].value == Decimal("0.00")
    assert saved.projected_cost == Decimal("290.00")

    again = get_project_budget(project.id, db, profile.id)
    assert [(line.description, line.is_heading, line.group_label) for line in again.lines] == [
        ("Kitchen", True, None),
        ("Cabinets", False, "Kitchen"),
        ("Handles", False, "Kitchen"),
        ("Delivery", False, None),
    ]
    assert again.projected_cost == Decimal("290.00")


def test_a_heading_name_stops_at_80_characters():
    db, profile, project = _db()
    with pytest.raises(HTTPException) as caught:
        replace_project_budget(
            project.id,
            BudgetReplace(lines=[BudgetLineIn(description="K" * 81, is_heading=True)]),
            db,
            profile.id,
        )
    assert caught.value.status_code == 400
    assert get_project_budget(project.id, db, profile.id).lines == []


def test_income_lines_stay_out_of_the_projected_cost():
    db, profile, project = _db()
    saved = replace_project_budget(
        project.id,
        BudgetReplace(
            lines=[
                BudgetLineIn(description="Kitchen", is_heading=True, section="cost"),
                BudgetLineIn(
                    description="Cabinets",
                    quantity=Decimal("2"),
                    value=Decimal("100"),
                    group_label="Kitchen",
                    section="cost",
                ),
                BudgetLineIn(description="Original", is_heading=True, section="income"),
                BudgetLineIn(
                    description="Quote",
                    quantity=Decimal("4"),
                    value=Decimal("1000"),
                    group_label="Original",
                    section="income",
                ),
                BudgetLineIn(description="VO 01", is_heading=True, section="income"),
                BudgetLineIn(
                    description="Island",
                    quantity=Decimal("1"),
                    value=Decimal("250.5"),
                    group_label="VO 01",
                    section="income",
                ),
            ],
            income_source="lines",
            quoted_amount=Decimal("1000"),
        ),
        db,
        profile.id,
    )
    assert saved.projected_cost == Decimal("200.00")
    assert saved.projected_income == Decimal("1250.50")
    assert saved.income_source == "lines"
    assert saved.quoted_amount == Decimal("1000.00")
    income = [line for line in saved.lines if line.section == "income"]
    assert [(line.description, line.is_heading, line.quantity, line.line_total) for line in income] == [
        ("Original", True, Decimal("0.00"), Decimal("0.00")),
        ("Quote", False, Decimal("1.00"), Decimal("1000.00")),
        ("VO 01", True, Decimal("0.00"), Decimal("0.00")),
        ("Island", False, Decimal("1.00"), Decimal("250.50")),
    ]
    assert income[3].group_label == "VO 01"

    again = get_project_budget(project.id, db, profile.id)
    assert again.projected_cost == Decimal("200.00")
    assert again.projected_income == Decimal("1250.50")
    assert [line.section for line in again.lines] == ["cost", "cost", "income", "income", "income", "income"]


def test_a_budget_line_section_must_be_cost_or_income():
    db, profile, project = _db()
    with pytest.raises(HTTPException) as caught:
        replace_project_budget(
            project.id,
            BudgetReplace(lines=[BudgetLineIn(description="Extra", value=Decimal("10"), section="other")]),
            db,
            profile.id,
        )
    assert caught.value.status_code == 400
    assert get_project_budget(project.id, db, profile.id).lines == []


def test_income_stops_at_200_lines_without_dropping_cost():
    db, profile, project = _db()
    replace_project_budget(
        project.id,
        BudgetReplace(lines=[BudgetLineIn(description="Timber", quantity=Decimal("1"), value=Decimal("10"))]),
        db,
        profile.id,
    )
    lines = [
        BudgetLineIn(description=f"VO {i}", quantity=Decimal("1"), value=Decimal("1"), section="income")
        for i in range(201)
    ]
    with pytest.raises(HTTPException) as caught:
        replace_project_budget(project.id, BudgetReplace(lines=lines, income_source="lines"), db, profile.id)
    assert caught.value.status_code == 400
    kept = get_project_budget(project.id, db, profile.id)
    assert [line.description for line in kept.lines] == ["Timber"]
    assert kept.projected_cost == Decimal("10.00")
    assert kept.projected_income == Decimal("0.00")


def test_a_budget_stops_at_200_lines():
    db, profile, project = _db()
    lines = [
        BudgetLineIn(description=f"Line {i}", quantity=Decimal("1"), value=Decimal("1"))
        for i in range(201)
    ]
    with pytest.raises(HTTPException) as caught:
        replace_project_budget(project.id, BudgetReplace(lines=lines), db, profile.id)
    assert caught.value.status_code == 400
    assert get_project_budget(project.id, db, profile.id).lines == []
