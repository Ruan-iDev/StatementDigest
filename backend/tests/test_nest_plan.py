"""Edge instructions on a jobcard stay with the cutting report."""

from datetime import datetime

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import UserProfile
from app.modules.cabinet.nest_plan import clean_nest_plan
from app.modules.cabinet.schemas import NestCutout, NestEdge, NestPanel, NestPlan
from app.modules.practice.models import PracticeParty, PracticeSettings
from app.modules.stone.api import create_job, duplicate_job, get_job, save_nest_plan
from app.modules.stone.models import StoneJob, StoneJobLine
from app.modules.stone.schemas import JobCreate


def _db():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(
        bind=engine,
        tables=[
            UserProfile.__table__,
            PracticeParty.__table__,
            PracticeSettings.__table__,
            StoneJob.__table__,
            StoneJobLine.__table__,
        ],
    )
    db = sessionmaker(bind=engine, autoflush=False)()
    profile = UserProfile(name="Workshop")
    db.add(profile)
    db.flush()
    client = PracticeParty(
        user_profile_id=profile.id,
        kind="client",
        party_type="business",
        name="Duiker",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add(client)
    db.commit()
    return db, profile.id, client.id


def test_an_edge_instruction_is_kept_and_copied():
    db, profile_id, client_id = _db()
    job = create_job(JobCreate(party_id=client_id), db, profile_id)
    saved = save_nest_plan(
        job.id,
        NestPlan(
            panels={
                "9:0:0:900x900": NestPanel(
                    x=10,
                    y=12,
                    rotation=90,
                    edges={"lengthA": NestEdge(symbol="polish", note="Polish flush with the sample")},
                )
            }
        ),
        db,
        profile_id,
    )
    assert saved.panels["9:0:0:900x900"].edges["lengthA"].note == "Polish flush with the sample"
    again = get_job(job.id, db, profile_id)
    assert again.nest_plan.panels["9:0:0:900x900"].rotation == 90
    copy = duplicate_job(job.id, db, profile_id)
    assert copy.id != job.id
    assert copy.nest_plan.panels["9:0:0:900x900"].edges["lengthA"].symbol == "polish"


def test_cutouts_are_kept_rounded_and_copied():
    db, profile_id, client_id = _db()
    job = create_job(JobCreate(party_id=client_id), db, profile_id)
    saved = save_nest_plan(
        job.id,
        NestPlan(
            panels={
                "9:0:0:1000x600": NestPanel(
                    x=10,
                    y=12,
                    cutouts=[
                        NestCutout(shape="rectangle", length=200.006, width=100.004, x=40, y=250),
                        NestCutout(shape="square", length=80.004, width=1, x=300, y=10),
                        NestCutout(shape="circle", x=100, y=80, radius=25.006),
                    ],
                )
            }
        ),
        db,
        profile_id,
    )
    cuts = saved.panels["9:0:0:1000x600"].cutouts
    assert [(cut.shape, cut.length, cut.width, cut.x, cut.y, cut.radius) for cut in cuts] == [
        ("rectangle", 200.01, 100.0, 40.0, 250.0, None),
        ("square", 80.0, 80.0, 300.0, 10.0, None),
        ("circle", None, None, 100.0, 80.0, 25.01),
    ]
    copy = duplicate_job(job.id, db, profile_id)
    assert copy.nest_plan.panels["9:0:0:1000x600"].cutouts[1].width == 80.0
    assert copy.nest_plan.panels["9:0:0:1000x600"].cutouts[2].radius == 25.01


def test_a_cutout_must_be_a_known_shape_with_a_size():
    with pytest.raises(HTTPException):
        clean_nest_plan(NestPlan(panels={"a": NestPanel(cutouts=[NestCutout(shape="triangle", length=10, width=10, x=0, y=0)])}))
    with pytest.raises(HTTPException):
        clean_nest_plan(NestPlan(panels={"a": NestPanel(cutouts=[NestCutout(shape="circle", x=10, y=10)])}))
    with pytest.raises(HTTPException):
        clean_nest_plan(NestPlan(panels={"a": NestPanel(cutouts=[NestCutout(shape="rectangle", length=0, width=10, x=0, y=0)])}))
    with pytest.raises(HTTPException):
        clean_nest_plan(NestPlan(panels={"a": NestPanel(cutouts=[NestCutout(shape="rectangle", length=10, width=10, x=-1, y=0)])}))
    four = [NestCutout(shape="circle", x=10, y=10, radius=2) for _ in range(4)]
    with pytest.raises(HTTPException):
        clean_nest_plan(NestPlan(panels={"a": NestPanel(cutouts=four)}))


def test_an_edge_needs_a_known_symbol_and_a_note():
    with pytest.raises(HTTPException):
        clean_nest_plan(NestPlan(panels={"a": NestPanel(edges={"lengthA": NestEdge(symbol="polish", note="  ")})}))
    with pytest.raises(HTTPException):
        clean_nest_plan(NestPlan(panels={"a": NestPanel(edges={"top": NestEdge(symbol="polish", note="Hone it")})}))
