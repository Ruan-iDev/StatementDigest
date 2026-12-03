"""Stone Flow jobcards belong to a Work Flow client and use their own numbers."""

from datetime import datetime
from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import UserProfile
from app.modules.practice.models import PracticeParty, PracticeProduct, PracticeSettings
from app.modules.stone.api import create_job, delete_job, duplicate_job, list_jobs, update_job
from app.modules.stone.models import StoneJob, StoneJobLine
from app.modules.stone.schemas import JobCreate, JobLineIn, JobUpdate


def _db():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(
        bind=engine,
        tables=[
            UserProfile.__table__,
            PracticeParty.__table__,
            PracticeSettings.__table__,
            PracticeProduct.__table__,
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
    other = PracticeParty(
        user_profile_id=profile.id,
        kind="client",
        party_type="individual",
        name="Other client",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    supplier = PracticeParty(
        user_profile_id=profile.id,
        kind="supplier",
        party_type="business",
        name="Slab yard",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add_all([client, other, supplier])
    db.commit()
    return db, profile.id, client.id, other.id, supplier.id


def test_a_client_jobcard_is_numbered_and_listed_on_that_client():
    db, profile_id, client_id, other_id, _supplier_id = _db()
    first = create_job(JobCreate(party_id=client_id), db, profile_id)
    second = create_job(JobCreate(party_id=other_id), db, profile_id)
    assert first.number == "SJ-001"
    assert second.number == "SJ-002"
    assert first.client_name == "Duiker"
    assert first.total == 0
    on_client = list_jobs(party_id=client_id, db=db, profile_id=profile_id)
    assert [row.number for row in on_client] == ["SJ-001"]


def test_a_supplier_cannot_own_a_jobcard():
    db, profile_id, _client_id, _other_id, supplier_id = _db()
    with pytest.raises(HTTPException) as caught:
        create_job(JobCreate(party_id=supplier_id), db, profile_id)
    assert caught.value.status_code == 404


def test_duplicate_moves_and_delete_stay_on_the_client_card():
    db, profile_id, client_id, other_id, _supplier_id = _db()
    created = create_job(JobCreate(party_id=client_id), db, profile_id)
    saved = update_job(
        created.id,
        JobUpdate(job_reference="Kitchen slab"),
        db,
        profile_id,
    )
    assert saved.job_reference == "Kitchen slab"
    moved = update_job(created.id, JobUpdate(party_id=other_id), db, profile_id)
    assert moved.client_name == "Other client"
    assert moved.job_reference == "Kitchen slab"
    copy = duplicate_job(created.id, db, profile_id)
    assert copy.number == "SJ-002"
    assert copy.party_id == other_id
    assert copy.job_reference == "Kitchen slab"
    delete_job(created.id, db, profile_id)
    left = list_jobs(party_id=None, db=db, profile_id=profile_id)
    assert [row.number for row in left] == ["SJ-002"]


def test_saved_products_are_priced_and_copied():
    db, profile_id, client_id, _other_id, _supplier_id = _db()
    product = PracticeProduct(
        user_profile_id=profile_id,
        name="Quartz",
        family="quantitative",
        retail_price=Decimal("100.00"),
        cost_price=Decimal("80.00"),
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add(product)
    db.commit()
    created = create_job(JobCreate(party_id=client_id), db, profile_id)
    saved = update_job(
        created.id,
        JobUpdate(lines=[JobLineIn(product_id=product.id, quantity=Decimal("2"), notes="Honed edge")]),
        db,
        profile_id,
    )
    assert saved.total == Decimal("200.00")
    assert saved.lines[0].name == "Quartz"
    assert saved.lines[0].notes == "Honed edge"
    copy = duplicate_job(created.id, db, profile_id)
    assert copy.total == Decimal("200.00")
    assert copy.lines[0].name == "Quartz"
    assert copy.lines[0].notes == "Honed edge"
    assert copy.lines[0].id != saved.lines[0].id
