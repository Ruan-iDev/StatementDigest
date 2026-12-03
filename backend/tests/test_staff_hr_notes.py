"""HR notes stay on the staff folder and keep a category for a later report."""

from datetime import date, datetime

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import UserProfile
from app.modules.practice.models import (
    PracticeExpense,
    PracticeProject,
    PracticeStaff,
    PracticeStaffHrNote,
    PracticeStaffLoan,
    PracticeStaffWageHistory,
    PracticeTravel,
    PracticeWage,
)
from app.modules.practice.schemas import StaffHrNoteCreate, StaffHrNoteUpdate
from app.modules.practice.staff import (
    create_staff_hr_note,
    delete_staff_hr_note,
    list_staff_hr_notes,
    staff_hr_notes,
    staff_statement,
    update_staff_hr_note,
)


def _db():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(
        bind=engine,
        tables=[
            UserProfile.__table__,
            PracticeProject.__table__,
            PracticeStaff.__table__,
            PracticeStaffHrNote.__table__,
            PracticeStaffLoan.__table__,
            PracticeStaffWageHistory.__table__,
            PracticeWage.__table__,
            PracticeExpense.__table__,
            PracticeTravel.__table__,
        ],
    )
    db = sessionmaker(bind=engine)()
    profile = UserProfile(name="Workshop")
    db.add(profile)
    db.flush()
    staff = PracticeStaff(
        user_profile_id=profile.id,
        name="Thabo Maseko",
        wage_period="week",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    other = PracticeStaff(
        user_profile_id=profile.id,
        name="Ayesha Khan",
        wage_period="week",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add(staff)
    db.add(other)
    db.commit()
    return db, profile, staff, other


def test_hr_note_keeps_its_category_and_stays_off_the_wage_statement():
    db, profile, staff, _other = _db()
    saved = create_staff_hr_note(
        staff.id,
        StaffHrNoteCreate(
            category="warning",
            body="  Late to the Monday site meeting.  ",
            occurred_on=date(2026, 11, 2),
        ),
        db,
        profile.id,
    )
    assert saved.category == "warning"
    assert saved.body == "Late to the Monday site meeting."
    assert saved.occurred_on == date(2026, 11, 2)
    assert saved.staff_name == "Thabo Maseko"

    folder = staff_hr_notes(staff.id, None, db, profile.id)
    assert len(folder) == 1
    assert folder[0].id == saved.id

    statement = staff_statement(staff.id, db, profile.id)
    assert statement.totals.count == 0
    assert statement.wages == []
    assert statement.loans == []


def test_hr_note_requires_a_known_category_and_some_text():
    db, profile, staff, _other = _db()
    with pytest.raises(HTTPException) as missing:
        create_staff_hr_note(
            staff.id,
            StaffHrNoteCreate(category="meeting", body="Talked through the job."),
            db,
            profile.id,
        )
    assert missing.value.status_code == 400
    assert "Warnings" in str(missing.value.detail)

    with pytest.raises(HTTPException) as blank:
        create_staff_hr_note(
            staff.id,
            StaffHrNoteCreate(category="general", body="   "),
            db,
            profile.id,
        )
    assert blank.value.status_code == 400
    assert staff_hr_notes(staff.id, None, db, profile.id) == []


def test_hr_notes_filter_by_category_for_a_later_report():
    db, profile, staff, other = _db()
    create_staff_hr_note(
        staff.id,
        StaffHrNoteCreate(category="positive", body="Client praised the finish.", occurred_on=date(2026, 10, 1)),
        db,
        profile.id,
    )
    create_staff_hr_note(
        staff.id,
        StaffHrNoteCreate(category="negative", body="Rework on the doors.", occurred_on=date(2026, 10, 8)),
        db,
        profile.id,
    )
    create_staff_hr_note(
        other.id,
        StaffHrNoteCreate(category="performance", body="Monthly performance meeting.", occurred_on=date(2026, 10, 3)),
        db,
        profile.id,
    )

    warnings = list_staff_hr_notes("warning", None, 500, db, profile.id)
    assert warnings == []

    reviews = list_staff_hr_notes("negative", None, 500, db, profile.id)
    assert len(reviews) == 1
    assert reviews[0].staff_name == "Thabo Maseko"
    assert reviews[0].body == "Rework on the doors."

    one_person = staff_hr_notes(other.id, "performance", db, profile.id)
    assert len(one_person) == 1
    assert one_person[0].category == "performance"
    assert staff_hr_notes(staff.id, "performance", db, profile.id) == []

    moved = update_staff_hr_note(
        staff.id,
        reviews[0].id,
        StaffHrNoteUpdate(category="general", body="Rework on the doors, now a general note."),
        db,
        profile.id,
    )
    assert moved.category == "general"
    assert list_staff_hr_notes("negative", None, 500, db, profile.id) == []
    assert len(list_staff_hr_notes("general", None, 500, db, profile.id)) == 1


def test_removing_an_hr_note_drops_it_from_the_folder():
    db, profile, staff, _other = _db()
    saved = create_staff_hr_note(
        staff.id,
        StaffHrNoteCreate(category="general", body="Collected the new boots."),
        db,
        profile.id,
    )
    delete_staff_hr_note(staff.id, saved.id, db, profile.id)
    assert staff_hr_notes(staff.id, None, db, profile.id) == []


def test_hr_notes_stay_on_this_profile():
    db, profile, staff, _other = _db()
    saved = create_staff_hr_note(
        staff.id,
        StaffHrNoteCreate(category="warning", body="Verbal warning for the missed call."),
        db,
        profile.id,
    )
    outsider = UserProfile(name="Other shop")
    db.add(outsider)
    db.commit()
    assert list_staff_hr_notes(None, None, 500, db, outsider.id) == []
    with pytest.raises(HTTPException) as caught:
        delete_staff_hr_note(staff.id, saved.id, db, outsider.id)
    assert caught.value.status_code == 404
    assert len(staff_hr_notes(staff.id, None, db, profile.id)) == 1
