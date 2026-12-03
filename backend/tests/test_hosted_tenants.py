"""A phone code lets one computer hand its database to the host."""

from sqlalchemy.orm import sessionmaker

from app.database import Base, make_engine
from app.hosted_tenants import (
    HostedLinkError,
    complete_pair,
    engine_for_token,
    login_tenant,
    pair_status,
    publish_invite,
    start_pair,
)
from app.models import AppUser
from app.security import hash_password


def _books(path, username="ruan", password="secret-pass"):
    url = f"sqlite:///{path.as_posix()}"
    engine = make_engine(url)
    Base.metadata.create_all(engine)
    db = sessionmaker(bind=engine)()
    if username:
        db.add(AppUser(username=username, password_hash=hash_password(password)))
        db.commit()
    db.close()
    engine.dispose()
    return url


def test_the_computer_links_and_the_phone_signs_in(tmp_path, monkeypatch):
    monkeypatch.setenv("LEDGERFLOW_HOSTED_REGISTRY", str(tmp_path / "registry.sqlite"))
    url = _books(tmp_path / "books.sqlite")
    pair = start_pair()
    linked = complete_pair(pair["code"].lower(), "  Northwind   Electrical ", url)
    assert linked["business_name"] == "Northwind Electrical"
    assert linked["business_code"]
    status = pair_status(pair["id"])
    assert status["status"] == "linked"
    assert status["business_code"] == linked["business_code"]
    assert "sqlite" not in str(status)
    signed = login_tenant(linked["business_code"].lower(), "ruan", "secret-pass", "phone")
    assert signed["username"] == "ruan"
    assert engine_for_token(signed["token"]) is not None
    try:
        login_tenant(linked["business_code"], "ruan", "nope", None)
    except HostedLinkError as exc:
        assert exc.status == 401
    else:
        raise AssertionError("wrong password was accepted")
    try:
        complete_pair(pair["code"], "Northwind", url)
    except HostedLinkError as exc:
        assert "not waiting" in exc.message
    else:
        raise AssertionError("the code was used twice")


def test_the_hosted_site_opens_its_own_file(tmp_path, monkeypatch):
    import app.database as database

    monkeypatch.setattr(database.settings, "hosted", True)
    monkeypatch.setattr(database, "DATA_DIR", tmp_path)
    assert database.active_database_url() == f"sqlite:///{(tmp_path / 'flow-host.db').as_posix()}"


def test_the_computer_scan_reuses_the_same_business_code(tmp_path, monkeypatch):
    monkeypatch.setenv("LEDGERFLOW_HOSTED_REGISTRY", str(tmp_path / "registry.sqlite"))
    url = _books(tmp_path / "books.sqlite")
    first = publish_invite("Northwind", url)
    again = publish_invite("Northwind Electrical", url)
    assert again["business_code"] == first["business_code"]
    assert again["business_name"] == "Northwind Electrical"
    assert "sqlite" not in str(again)
    signed = login_tenant(again["business_code"], "ruan", "secret-pass", "phone")
    assert signed["username"] == "ruan"
    other = publish_invite("Other", _books(tmp_path / "other.sqlite", username="ada", password="other-pass"))
    assert other["business_code"] != first["business_code"]


def test_a_database_without_a_sign_in_is_refused(tmp_path, monkeypatch):
    monkeypatch.setenv("LEDGERFLOW_HOSTED_REGISTRY", str(tmp_path / "registry.sqlite"))
    url = _books(tmp_path / "empty.sqlite", username="")
    pair = start_pair()
    try:
        complete_pair(pair["code"], "Northwind", url)
    except HostedLinkError as exc:
        assert "sign-in" in exc.message
    else:
        raise AssertionError("empty database was linked")
