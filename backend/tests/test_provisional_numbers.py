"""Offline quote, invoice, and RFQ numbers use an s- tag until sync can see the cloud sequence."""

from datetime import datetime
from decimal import Decimal

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.services.cloud_sync as cloud_sync
from app.database import Base
from app.models import UserProfile
from app.modules.practice.models import (
    PracticeDocument,
    PracticeEntry,
    PracticeProject,
    PracticeTemplate,
)
from app.modules.practice.templates import (
    extract_seq,
    promote_provisional_documents,
    take_number,
    use_provisional_numbers,
)
from app.services.cloud_sync import (
    FlowChange,
    FlowIdCounter,
    FlowRowClock,
    FlowSyncState,
    enable_change_log,
    run_sync,
)


@pytest.fixture(autouse=True)
def _provisional_off():
    use_provisional_numbers(False)
    yield
    use_provisional_numbers(False)


def _session():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(
        bind=engine,
        tables=[
            UserProfile.__table__,
            PracticeTemplate.__table__,
            PracticeProject.__table__,
            PracticeDocument.__table__,
            PracticeEntry.__table__,
        ],
    )
    db = sessionmaker(bind=engine)()
    profile = UserProfile(name="Workshop")
    db.add(profile)
    db.flush()
    project = PracticeProject(
        user_profile_id=profile.id,
        name="Kitchen",
        status="open",
        created_at=datetime(2026, 11, 1, 8, 0, 0),
        updated_at=datetime(2026, 11, 1, 8, 0, 0),
    )
    db.add(project)
    db.flush()
    db.add(
        PracticeTemplate(
            user_profile_id=profile.id,
            kind="invoice",
            number_prefix="INV",
            number_width=3,
            number_next=5,
            updated_at=datetime(2026, 11, 1, 8, 0, 0),
        )
    )
    db.add(
        PracticeTemplate(
            user_profile_id=profile.id,
            kind="quote",
            number_prefix="QTE",
            number_width=3,
            number_next=1,
            updated_at=datetime(2026, 11, 1, 8, 0, 0),
        )
    )
    db.add(
        PracticeDocument(
            user_profile_id=profile.id,
            kind="invoice",
            number="INV-004",
            title="Already issued",
            amount=Decimal("10.00"),
            status="draft",
            created_at=datetime(2026, 11, 1, 9, 0, 0),
            updated_at=datetime(2026, 11, 1, 9, 0, 0),
        )
    )
    db.commit()
    return db, profile.id, project.id


def test_offline_number_uses_s_tag_and_leaves_the_real_sequence():
    use_provisional_numbers(True)
    db, profile_id, _project_id = _session()
    assert extract_seq("s-INV-001", "INV") is None

    first = take_number(db, profile_id, "invoice")
    db.add(
        PracticeDocument(
            user_profile_id=profile_id,
            kind="invoice",
            number=first,
            title="First offline",
            amount=Decimal("1.00"),
            status="draft",
        )
    )
    db.flush()
    second = take_number(db, profile_id, "invoice")
    db.add(
        PracticeDocument(
            user_profile_id=profile_id,
            kind="invoice",
            number=second,
            title="Second offline",
            amount=Decimal("1.00"),
            status="draft",
        )
    )
    db.flush()
    quote = take_number(db, profile_id, "quote")
    db.commit()

    assert first == "s-INV-001"
    assert second == "s-INV-002"
    assert quote == "s-QTE-001"
    invoice_next = (
        db.query(PracticeTemplate.number_next)
        .filter(PracticeTemplate.user_profile_id == profile_id, PracticeTemplate.kind == "invoice")
        .scalar()
    )
    assert invoice_next == 5

    use_provisional_numbers(False)
    real = take_number(db, profile_id, "invoice")
    db.commit()
    assert real == "INV-005"
    db.close()


def test_promote_replaces_s_tag_in_order_and_rewrites_the_trail():
    use_provisional_numbers(True)
    db, profile_id, project_id = _session()
    early = PracticeDocument(
        user_profile_id=profile_id,
        kind="invoice",
        number="s-INV-001",
        title="Early",
        amount=Decimal("1.00"),
        status="draft",
        project_id=project_id,
        created_at=datetime(2026, 11, 23, 10, 0, 0),
        updated_at=datetime(2026, 11, 23, 10, 0, 0),
    )
    later = PracticeDocument(
        user_profile_id=profile_id,
        kind="invoice",
        number="s-INV-0010",
        title="Later",
        amount=Decimal("2.00"),
        status="draft",
        created_at=datetime(2026, 11, 23, 11, 0, 0),
        updated_at=datetime(2026, 11, 23, 11, 0, 0),
    )
    quote = PracticeDocument(
        user_profile_id=profile_id,
        kind="quote",
        number="s-QTE-001",
        title="Quote",
        amount=Decimal("3.00"),
        status="draft",
        created_at=datetime(2026, 11, 23, 12, 0, 0),
        updated_at=datetime(2026, 11, 23, 12, 0, 0),
    )
    db.add_all([early, later, quote])
    db.flush()
    db.add(
        PracticeEntry(
            user_profile_id=profile_id,
            project_id=project_id,
            entry_type="invoice",
            title="Invoice s-INV-001 from s-QTE-001",
            body="against s-INV-0010",
            document_id=early.id,
            created_at=datetime(2026, 11, 23, 10, 5, 0),
        )
    )
    db.commit()

    assert promote_provisional_documents(db) == 3
    db.commit()

    numbers = {
        row.title: row.number
        for row in db.query(PracticeDocument).filter(PracticeDocument.user_profile_id == profile_id).all()
    }
    assert numbers["Already issued"] == "INV-004"
    assert numbers["Early"] == "INV-005"
    assert numbers["Later"] == "INV-006"
    assert numbers["Quote"] == "QTE-001"
    entry = db.query(PracticeEntry).one()
    assert entry.title == "Invoice INV-005 from QTE-001"
    assert entry.body == "against INV-006"
    invoice_next = (
        db.query(PracticeTemplate.number_next)
        .filter(PracticeTemplate.user_profile_id == profile_id, PracticeTemplate.kind == "invoice")
        .scalar()
    )
    assert invoice_next == 7
    db.close()


def _sync_engine(role: str | None = None):
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    if role:
        engine.flow_sync_role = role
    Base.metadata.create_all(
        bind=engine,
        tables=[
            UserProfile.__table__,
            PracticeTemplate.__table__,
            PracticeProject.__table__,
            PracticeDocument.__table__,
            PracticeEntry.__table__,
            FlowChange.__table__,
            FlowRowClock.__table__,
            FlowIdCounter.__table__,
            FlowSyncState.__table__,
        ],
    )
    enable_change_log(engine)
    return engine


def test_sync_replaces_the_s_tag_before_the_cloud_keeps_it():
    local = _sync_engine()
    cloud = _sync_engine("cloud")
    with local.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO flow_sync_state (key, value) VALUES ('catchup_done', '1') "
                "ON CONFLICT(key) DO UPDATE SET value = '1'"
            )
        )
    db = sessionmaker(bind=local)()
    profile = UserProfile(name="Workshop")
    db.add(profile)
    db.flush()
    project = PracticeProject(
        user_profile_id=profile.id,
        name="Kitchen",
        status="open",
        created_at=datetime(2026, 11, 1, 8, 0, 0),
        updated_at=datetime(2026, 11, 1, 8, 0, 0),
    )
    db.add(project)
    db.flush()
    db.add(
        PracticeTemplate(
            user_profile_id=profile.id,
            kind="invoice",
            number_prefix="INV",
            number_width=3,
            number_next=5,
            updated_at=datetime(2026, 11, 1, 8, 0, 0),
        )
    )
    db.add(
        PracticeDocument(
            user_profile_id=profile.id,
            kind="invoice",
            number="INV-004",
            title="Already issued",
            amount=Decimal("10.00"),
            status="draft",
            created_at=datetime(2026, 11, 1, 9, 0, 0),
            updated_at=datetime(2026, 11, 1, 9, 0, 0),
        )
    )
    offline = PracticeDocument(
        user_profile_id=profile.id,
        kind="invoice",
        number="s-INV-001",
        title="Offline",
        amount=Decimal("20.00"),
        status="draft",
        project_id=project.id,
        created_at=datetime(2026, 11, 23, 10, 0, 0),
        updated_at=datetime(2026, 11, 23, 10, 0, 0),
    )
    db.add(offline)
    db.flush()
    db.add(
        PracticeEntry(
            user_profile_id=profile.id,
            project_id=project.id,
            entry_type="invoice",
            title="Invoice s-INV-001",
            body="against s-INV-001",
            document_id=offline.id,
            created_at=datetime(2026, 11, 23, 10, 5, 0),
        )
    )
    db.commit()
    db.close()

    result = run_sync(local_engine=local, cloud_engine=cloud, device_id="dev-a")
    assert result["error"] is None

    with local.connect() as conn:
        local_numbers = [row[0] for row in conn.execute(text("SELECT number FROM practice_documents ORDER BY number"))]
        local_title = conn.execute(text("SELECT title FROM practice_entries")).scalar()
    with cloud.connect() as conn:
        cloud_numbers = [row[0] for row in conn.execute(text("SELECT number FROM practice_documents ORDER BY number"))]
        cloud_title = conn.execute(text("SELECT title FROM practice_entries")).scalar()
    assert local_numbers == ["INV-004", "INV-005"]
    assert cloud_numbers == ["INV-004", "INV-005"]
    assert local_title == "Invoice INV-005"
    assert cloud_title == "Invoice INV-005"
    assert cloud_sync.syncing() is False
