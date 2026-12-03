"""The computer approves a phone. The database password is not sent to the phone."""

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import get_db
from app.mobile_link import (
    approve,
    decline,
    list_devices,
    list_pending,
    request_link,
    request_status,
    reset_for_tests,
    unlink_device,
)
from app.mobile_session import MobileSessionError, adopt_engine, mobile_engine, reset_for_tests as reset_sessions
from app.models import UserProfile
from app.services.cloud_sync import FlowRowClock

DEVICE = "phone-device-1"


@pytest.fixture(autouse=True)
def _isolated_approvals(monkeypatch, tmp_path):
    reset_for_tests()
    reset_sessions()
    monkeypatch.setattr("app.mobile_link.approvals_path", lambda: tmp_path / "mobile-devices.json")
    yield
    reset_for_tests()
    reset_sessions()
    mobile_engine.set(None)


def _ask(name: str = "Workshop phone"):
    return request_link("phone-token", "Ruan", DEVICE, name)


def test_a_phone_request_does_not_touch_the_cloud_file(monkeypatch):
    written: list[dict] = []
    monkeypatch.setattr("app.cloud_link_store.save", lambda data: written.append(data))
    row = _ask()
    assert row["status"] == "pending"
    assert row["device_name"] == "Workshop phone"
    assert "db_password" not in row
    assert written == []
    assert list_pending() == [
        {"id": row["id"], "status": "pending", "device_name": "Workshop phone", "username": "Ruan"}
    ]


def test_checking_does_not_ask_the_computer():
    row = request_link("phone-token", "Ruan", DEVICE, "Workshop phone", notify=False)
    assert row["status"] == "new"
    assert list_pending() == []


def test_the_same_sign_in_can_approve_from_the_computer():
    opened: list[str] = []
    row = _ask()
    approved = approve(row["id"], "phone-token", opener=lambda token: opened.append(token))
    assert approved["status"] == "approved"
    assert opened == ["phone-token"]
    assert list_pending() == []


def test_the_computer_approves_and_a_later_visit_opens_without_asking_again():
    opened: list[str] = []
    row = _ask()

    def opener(token: str) -> None:
        opened.append(token)

    approved = approve(row["id"], "pc-token", opener=opener)
    assert approved["status"] == "approved"
    assert opened == ["phone-token"]
    assert list_pending() == []
    assert request_status(row["id"], "phone-token")["status"] == "approved"

    again = request_link("phone-token", "Ruan", DEVICE, "Workshop phone", opener=opener)
    assert again["status"] == "approved"
    assert opened == ["phone-token", "phone-token"]
    assert list_pending() == []


def test_decline_keeps_the_database_closed():
    opened: list[str] = []
    row = _ask()
    declined = decline(row["id"], "pc-token")
    assert declined["status"] == "declined"
    assert opened == []
    assert request_status(row["id"], "phone-token")["status"] == "declined"
    assert list_pending() == []


def test_unlink_removes_the_phone_and_closes_its_session(monkeypatch):
    closed: list[str] = []
    monkeypatch.setattr("app.mobile_session.close_session", lambda token: closed.append(token))
    row = _ask()
    approve(row["id"], "pc-token", opener=lambda _token: None)
    assert list_devices()[0]["name"] == "Workshop phone"
    assert "db_password" not in list_devices()[0]
    unlink_device(DEVICE)
    assert list_devices() == []
    assert closed == ["phone-token"]
    again = request_link("phone-token", "Ruan", DEVICE, "Workshop phone", notify=False)
    assert again["status"] == "new"


def test_an_unresolved_direct_address_uses_the_ipv4_pooler(monkeypatch):
    from app.cloud_link_store import connection_parts

    monkeypatch.setattr("app.cloud_link_store._host_resolves", lambda _host: False)
    parts = connection_parts(
        {
            "status": "live",
            "project_ref": "proj",
            "project_region": "eu-central-1",
            "db_user": "postgres",
            "db_password": "secret-key",
            "db_host": "db.proj.supabase.co",
            "db_port": 5432,
        }
    )
    assert parts is not None
    user, password, host, port = parts
    assert user == "postgres.proj"
    assert password == "secret-key"
    assert host == "aws-0-eu-central-1.pooler.supabase.com"
    assert port == 5432


def test_approve_waits_when_the_computer_has_not_linked_supabase():
    row = _ask()

    def opener(_token: str) -> None:
        raise MobileSessionError("Link Supabase on this computer first.")

    try:
        approve(row["id"], "pc-token", opener=opener)
    except Exception as exc:
        assert "Link Supabase" in str(exc)
    else:
        raise AssertionError("approve opened a database that is not linked")
    assert list_pending()[0]["id"] == row["id"]


def test_a_phone_session_reads_its_own_database_and_stamps_the_clock():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    UserProfile.__table__.create(engine)
    FlowRowClock.__table__.create(engine)
    adopt_engine("phone-token", engine)
    token = mobile_engine.set(engine)
    try:
        db = next(get_db())
        try:
            db.add(UserProfile(name="Phone books"))
            db.commit()
        finally:
            db.close()
    finally:
        mobile_engine.reset(token)

    with sessionmaker(bind=engine)() as check:
        names = list(check.scalars(select(UserProfile.name)))
        clocks = list(check.scalars(select(FlowRowClock.table_name)))
    assert names == ["Phone books"]
    assert clocks == ["user_profiles"]
