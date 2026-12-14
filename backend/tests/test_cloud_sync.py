"""Dirty rows sync. A newer cloud stamp is not overwritten."""

from datetime import datetime

from sqlalchemy import create_engine, select, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.services.cloud_sync as cloud_sync
from app.database import Base
from app.models import Ledger, UserProfile
from app.services.cloud_sync import (
    FlowChange,
    FlowIdCounter,
    FlowRowClock,
    FlowSyncState,
    enable_change_log,
    reserve_now,
    run_sync,
)

OLD = datetime(2026, 1, 1, 0, 0, 0)
NEW = datetime(2026, 6, 1, 0, 0, 0)


def _engine(role: str | None = None):
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    if role:
        engine.flow_sync_role = role
    tables = [
        UserProfile.__table__,
        Ledger.__table__,
        FlowChange.__table__,
        FlowRowClock.__table__,
        FlowIdCounter.__table__,
        FlowSyncState.__table__,
    ]
    Base.metadata.create_all(bind=engine, tables=tables)
    enable_change_log(engine)
    return engine


def _pair():
    return _engine(), _engine("cloud")


def _quiet(engine):
    db = sessionmaker(bind=engine, autoflush=False)()
    db.info["sync_apply"] = True
    return db


def _names(engine):
    with engine.connect() as conn:
        rows = conn.execute(select(Ledger.__table__.c.name).order_by(Ledger.__table__.c.name)).all()
    return [row[0] for row in rows]


def _set_caught_up(engine):
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO flow_sync_state (key, value) VALUES ('catchup_done', '1') "
                "ON CONFLICT(key) DO UPDATE SET value = '1'"
            )
        )


def _plant_taken_ledgers(engine, claim_end: int):
    _set_caught_up(engine)
    db = sessionmaker(bind=engine, autoflush=False)()
    db.add(UserProfile(id=1, name="Workshop"))
    for ledger_id, name in ((5, "Taken"), (6, "Also taken"), (7, "Still taken")):
        db.add(Ledger(id=ledger_id, user_profile_id=1, name=name, type="expense"))
    db.commit()
    db.execute(
        text(
            "INSERT INTO flow_id_counter (table_name, next_id, claim_end) "
            "VALUES ('ledgers', 5, :end)"
        ),
        {"end": claim_end},
    )
    db.commit()
    db.close()


def test_assigned_id_skips_a_row_already_in_the_block():
    engine = _engine()
    _plant_taken_ledgers(engine, 20)
    db = sessionmaker(bind=engine, autoflush=False)()
    db.add(Ledger(user_profile_id=1, name="Panel Edit", type="expense"))
    db.commit()
    saved = db.scalar(select(Ledger).where(Ledger.name == "Panel Edit"))
    assert saved is not None and saved.id == 8
    nxt = db.execute(text("SELECT next_id FROM flow_id_counter WHERE table_name = 'ledgers'")).scalar()
    assert int(nxt) == 9
    db.close()


def test_full_id_block_still_saves_the_row():
    engine = _engine()
    _plant_taken_ledgers(engine, 8)
    db = sessionmaker(bind=engine, autoflush=False)()
    db.add(Ledger(user_profile_id=1, name="Panel Edit", type="expense"))
    db.commit()
    saved = db.scalar(select(Ledger).where(Ledger.name == "Panel Edit"))
    assert saved is not None and saved.id == 8
    db.close()


def test_new_ledger_pushes_once():
    local, cloud = _pair()
    db = sessionmaker(bind=local, autoflush=False)()
    profile = UserProfile(name="Workshop")
    db.add(profile)
    db.commit()
    profile_id = profile.id
    db.add(Ledger(user_profile_id=profile_id, name="Sales", type="income"))
    db.commit()
    db.close()

    first = run_sync(local_engine=local, cloud_engine=cloud, device_id="dev-a")
    assert first["error"] is None
    assert first["pushed"] >= 1
    assert _names(cloud) == ["Sales"]

    second = run_sync(local_engine=local, cloud_engine=cloud, device_id="dev-a")
    assert second["pushed"] == 0
    assert _names(cloud) == ["Sales"]

    db = sessionmaker(bind=local, autoflush=False)()
    db.add(Ledger(user_profile_id=profile_id, name="Road", type="income"))
    db.commit()
    db.close()
    third = run_sync(local_engine=local, cloud_engine=cloud, device_id="dev-a")
    assert third["pushed"] == 1
    assert _names(cloud) == ["Road", "Sales"]


def test_newer_cloud_row_is_not_overwritten():
    local, cloud = _pair()
    origin = _quiet(local)
    origin.add(UserProfile(id=1, name="Workshop", created_at=OLD, updated_at=OLD))
    origin.add(
        Ledger(
            id=1,
            user_profile_id=1,
            name="Old",
            type="income",
            created_at=OLD,
            updated_at=OLD,
        )
    )
    origin.add(
        FlowChange(
            table_name="ledgers",
            pk='{"id":1}',
            op="update",
            changed_at="2026-01-01T00:00:00",
            device_id="dev-a",
            state="pending",
        )
    )
    origin.commit()
    origin.close()

    remote = _quiet(cloud)
    remote.add(UserProfile(id=1, name="Workshop", created_at=NEW, updated_at=NEW))
    remote.add(
        Ledger(
            id=1,
            user_profile_id=1,
            name="New",
            type="income",
            created_at=NEW,
            updated_at=NEW,
        )
    )
    remote.commit()
    remote.close()

    result = run_sync(local_engine=local, cloud_engine=cloud, device_id="dev-a")
    assert result["error"] is None
    assert result["pushed"] == 0
    assert result["held"] >= 1
    assert _names(cloud) == ["New"]
    assert _names(local) == ["Old"]


def test_unchanged_rows_are_not_pushed():
    local, cloud = _pair()
    for engine in (local, cloud):
        db = _quiet(engine)
        db.add(UserProfile(id=1, name="Workshop", created_at=OLD, updated_at=OLD))
        db.add(
            Ledger(
                id=1,
                user_profile_id=1,
                name="Same",
                type="income",
                created_at=OLD,
                updated_at=OLD,
            )
        )
        db.commit()
        db.close()
    _set_caught_up(local)

    result = run_sync(local_engine=local, cloud_engine=cloud, device_id="dev-a")
    assert result["pushed"] == 0
    assert _names(cloud) == ["Same"]
    with local.connect() as conn:
        pending = conn.execute(text("SELECT COUNT(*) FROM flow_changes WHERE state = 'pending'")).scalar()
    assert pending == 0


def test_same_number_from_another_device_is_held():
    local, cloud = _pair()
    _set_caught_up(local)
    origin = _quiet(local)
    origin.add(UserProfile(id=1, name="Workshop", created_at=OLD, updated_at=OLD))
    origin.add(
        Ledger(
            id=5,
            user_profile_id=1,
            name="Road",
            type="income",
            created_at=NEW,
            updated_at=NEW,
        )
    )
    origin.add(
        FlowChange(
            table_name="ledgers",
            pk='{"id":5}',
            op="insert",
            changed_at="2026-06-01T00:00:00",
            device_id="dev-a",
            state="pending",
        )
    )
    origin.commit()
    origin.close()

    remote = _quiet(cloud)
    remote.add(UserProfile(id=1, name="Workshop", created_at=OLD, updated_at=OLD))
    remote.add(
        Ledger(
            id=5,
            user_profile_id=1,
            name="Office",
            type="income",
            created_at=OLD,
            updated_at=OLD,
        )
    )
    remote.add(
        FlowRowClock(
            table_name="ledgers",
            pk='{"id":5}',
            updated_at="2026-01-01T00:00:00",
            device_id="other-device",
            op="upsert",
        )
    )
    remote.commit()
    remote.close()

    result = run_sync(local_engine=local, cloud_engine=cloud, device_id="dev-a")
    assert result["held"] >= 1
    assert _names(cloud) == ["Office"]
    assert _names(local) == ["Road"]


def _office_pair():
    """Both sides already share one old ledger, and catch-up has finished."""
    local, cloud = _pair()
    for engine in (local, cloud):
        db = _quiet(engine)
        db.add(UserProfile(id=1, name="Workshop", created_at=OLD, updated_at=OLD))
        db.add(
            Ledger(
                id=1,
                user_profile_id=1,
                name="Office",
                type="income",
                created_at=OLD,
                updated_at=OLD,
            )
        )
        db.commit()
        db.close()
    _set_caught_up(local)
    return local, cloud


def test_row_saved_during_sync_is_not_deleted():
    """A change log written after sync starts must still protect that row."""
    local, cloud = _office_pair()

    def probe(engine, table_name):
        if table_name != "ledgers" or getattr(probe, "done", False):
            return
        probe.done = True
        db = sessionmaker(bind=engine, autoflush=False)()
        db.add(
            Ledger(
                user_profile_id=1,
                name="During",
                type="expense",
                created_at=OLD,
                updated_at=OLD,
            )
        )
        db.commit()
        db.close()

    cloud_sync._RECONCILE_PROBE = probe
    try:
        result = run_sync(local_engine=local, cloud_engine=cloud, device_id="dev-a")
    finally:
        cloud_sync._RECONCILE_PROBE = None
    assert result["error"] is None
    assert "During" in _names(local)

    again = run_sync(local_engine=local, cloud_engine=cloud, device_id="dev-a")
    assert again["error"] is None
    assert "During" in _names(cloud)


def test_row_written_during_sync_without_change_log_is_kept():
    local, cloud = _office_pair()
    stale = _quiet(local)
    stale.add(
        Ledger(
            id=2,
            user_profile_id=1,
            name="Stale",
            type="expense",
            created_at=OLD,
            updated_at=OLD,
        )
    )
    stale.commit()
    stale.close()

    def probe(engine, table_name):
        if table_name != "ledgers" or getattr(probe, "done", False):
            return
        probe.done = True
        db = _quiet(engine)
        db.add(
            Ledger(
                user_profile_id=1,
                name="Fresh",
                type="expense",
                created_at=datetime.utcnow(),
                updated_at=datetime.utcnow(),
            )
        )
        db.commit()
        db.close()

    cloud_sync._RECONCILE_PROBE = probe
    try:
        result = run_sync(local_engine=local, cloud_engine=cloud, device_id="dev-a")
    finally:
        cloud_sync._RECONCILE_PROBE = None
    assert result["error"] is None
    assert _names(local) == ["Fresh", "Office", "Stale"]
    with local.connect() as conn:
        pending = conn.execute(
            text("SELECT pk FROM flow_changes WHERE table_name = 'ledgers' AND op = 'insert' AND state = 'pending'")
        ).all()
    assert pending
    again = run_sync(local_engine=local, cloud_engine=cloud, device_id="dev-a")
    assert again["error"] is None
    assert "Stale" in _names(cloud)
    assert "Fresh" in _names(cloud)


def test_recorded_cloud_delete_removes_the_local_row():
    local, cloud = _office_pair()
    origin = _quiet(local)
    origin.add(
        Ledger(
            id=4,
            user_profile_id=1,
            name="Removed",
            type="expense",
            created_at=OLD,
            updated_at=OLD,
        )
    )
    origin.commit()
    origin.close()
    remote = _quiet(cloud)
    remote.add(
        FlowRowClock(
            table_name="ledgers",
            pk='{"id":4}',
            updated_at="2026-06-01T00:00:00",
            device_id="other-device",
            op="delete",
        )
    )
    remote.commit()
    remote.close()

    result = run_sync(local_engine=local, cloud_engine=cloud, device_id="dev-a")
    assert result["error"] is None
    assert "Removed" not in _names(local)
    assert "Office" in _names(local)


def test_missing_insert_does_not_delete_the_cloud_row():
    local, cloud = _office_pair()
    remote = _quiet(cloud)
    remote.add(
        Ledger(
            id=7,
            user_profile_id=1,
            name="Keep",
            type="expense",
            created_at=NEW,
            updated_at=NEW,
        )
    )
    remote.commit()
    remote.close()
    origin = _quiet(local)
    origin.add(
        FlowChange(
            table_name="ledgers",
            pk='{"id":7}',
            op="insert",
            changed_at="2026-11-23T14:03:23",
            device_id="dev-a",
            state="pending",
        )
    )
    origin.commit()
    origin.close()

    result = run_sync(local_engine=local, cloud_engine=cloud, device_id="dev-a")
    assert result["error"] is None
    assert "Keep" in _names(cloud)
    assert "Keep" in _names(local)


def test_recorded_delete_still_removes_the_cloud_row():
    local, cloud = _office_pair()
    for engine in (local, cloud):
        db = _quiet(engine)
        db.add(
            Ledger(
                id=3,
                user_profile_id=1,
                name="Gone",
                type="expense",
                created_at=OLD,
                updated_at=OLD,
            )
        )
        db.commit()
        db.close()
    with local.begin() as conn:
        conn.execute(text("DELETE FROM ledgers WHERE id = 3"))
    logged = _quiet(local)
    logged.add(
        FlowChange(
            table_name="ledgers",
            pk='{"id":3}',
            op="delete",
            changed_at="2026-11-23T14:03:23",
            device_id="dev-a",
            state="pending",
        )
    )
    logged.commit()
    logged.close()

    result = run_sync(local_engine=local, cloud_engine=cloud, device_id="dev-a")
    assert result["error"] is None
    assert "Gone" not in _names(cloud)
    assert "Gone" not in _names(local)


def test_first_sync_keeps_a_local_row_the_cloud_has_not_seen():
    local, cloud = _pair()
    origin = _quiet(local)
    origin.add(UserProfile(id=1, name="Workshop", created_at=OLD, updated_at=OLD))
    origin.add(
        Ledger(
            id=216,
            user_profile_id=1,
            name="Wage",
            type="expense",
            created_at=NEW,
            updated_at=NEW,
        )
    )
    origin.commit()
    origin.close()

    result = run_sync(local_engine=local, cloud_engine=cloud, device_id="dev-a")
    assert result["error"] is None
    assert "Wage" in _names(local)
    assert "Wage" in _names(cloud)


def test_empty_device_still_receives_cloud_rows():
    local, cloud = _pair()
    remote = _quiet(cloud)
    remote.add(UserProfile(id=1, name="Workshop", created_at=OLD, updated_at=OLD))
    remote.add(
        Ledger(
            id=1,
            user_profile_id=1,
            name="Cloud",
            type="income",
            created_at=NEW,
            updated_at=NEW,
        )
    )
    remote.commit()
    remote.close()

    result = run_sync(local_engine=local, cloud_engine=cloud, device_id="dev-b")
    assert result["error"] is None
    assert _names(local) == ["Cloud"]


def test_two_devices_reserve_different_invoice_numbers():
    first, cloud = _pair()
    second = _engine()
    for engine in (first, second):
        with engine.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO flow_sync_state (key, value) VALUES ('catchup_done', '0') "
                    "ON CONFLICT(key) DO NOTHING"
                )
            )

    opened = reserve_now(local_engine=first, cloud_engine=cloud)
    assert opened["reserved"] is True
    again = reserve_now(local_engine=second, cloud_engine=cloud)
    assert again["reserved"] is True

    def span(engine):
        with engine.connect() as conn:
            rows = dict(
                conn.execute(
                    text(
                        "SELECT key, value FROM flow_sync_state "
                        "WHERE key IN ('reserve:invoice', 'reserve:invoice:end')"
                    )
                ).all()
            )
        return int(rows["reserve:invoice"]), int(rows["reserve:invoice:end"])

    first_span = span(first)
    second_span = span(second)
    assert first_span[1] <= second_span[0]
    assert first_span[0] < first_span[1]
    assert second_span[0] < second_span[1]
