"""A phone code lets one computer hand its database to the host."""

from sqlalchemy.orm import sessionmaker

from app.database import Base, make_engine
from app.hosted_tenants import (
    HostedLinkError,
    complete_pair,
    engine_for_token,
    login_tenant,
    pair_status,
    invite_watch_status,
    note_phone_opened,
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


def test_the_phone_scan_is_what_closes_the_code(tmp_path, monkeypatch):
    monkeypatch.setenv("LEDGERFLOW_HOSTED_REGISTRY", str(tmp_path / "registry.sqlite"))
    url = _books(tmp_path / "books.sqlite")
    invited = publish_invite("Northwind", url)
    waiting = invite_watch_status(invited["watch"])
    assert waiting["opened"] is False
    assert waiting["business_code"] == invited["business_code"]
    assert "sqlite" not in str(waiting)
    seen = note_phone_opened(invited["watch"])
    assert seen["opened"] is True
    assert seen["business_name"] == "Northwind"
    assert "sqlite" not in str(seen)
    again = publish_invite("Northwind", url)
    assert again["watch"] != invited["watch"]
    assert invite_watch_status(again["watch"])["opened"] is False


def test_the_phone_remembers_the_linked_business(tmp_path, monkeypatch):
    monkeypatch.setenv("LEDGERFLOW_HOSTED_REGISTRY", str(tmp_path / "registry.sqlite"))
    url = _books(tmp_path / "books.sqlite")
    invited = publish_invite("Northwind", url)
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from starlette.requests import Request
    from starlette.responses import Response

    from app.api.hosted import PHONE_COOKIE, attach_phone_memory, router
    from app.hosted_tenants import public_business

    found = public_business(invited["business_code"].lower())
    assert found == {"business_code": invited["business_code"], "business_name": "Northwind"}
    assert public_business("NOPE") is None

    scope = {
        "type": "http",
        "http_version": "1.1",
        "method": "GET",
        "scheme": "https",
        "path": "/m/",
        "raw_path": b"/m/",
        "query_string": f"business={invited['business_code']}&watch={invited['watch']}".encode(),
        "headers": [],
        "client": ("127.0.0.1", 123),
        "server": ("flow-phone-books.fly.dev", 443),
    }
    page = Response()
    attach_phone_memory(Request(scope), page)
    assert f"{PHONE_COOKIE}={invited['business_code']}" in page.headers["set-cookie"]
    assert "HttpOnly" in page.headers["set-cookie"]
    assert "sqlite" not in page.headers["set-cookie"]

    blank = Response()
    attach_phone_memory(
        Request({**scope, "query_string": b"business=NOPE"}),
        blank,
    )
    assert "set-cookie" not in blank.headers

    app = FastAPI()
    app.include_router(router, prefix="/api")
    client = TestClient(app)
    missing = client.get("/api/hosted/device")
    assert missing.status_code == 200
    assert missing.json()["business_code"] == ""
    refused = client.post("/api/hosted/device", json={"business_code": "NOPE"})
    assert refused.status_code == 404
    assert "set-cookie" not in refused.headers

    saved = client.post("/api/hosted/device", json={"business_code": invited["business_code"].lower()})
    assert saved.status_code == 200
    assert saved.json() == {"business_code": invited["business_code"], "business_name": "Northwind"}
    assert "sqlite" not in saved.text
    assert f"{PHONE_COOKIE}={invited['business_code']}" in saved.headers["set-cookie"]
    again = client.get("/api/hosted/device")
    assert again.json()["business_name"] == "Northwind"

    signed = client.post(
        "/api/hosted/login",
        json={"business_code": invited["business_code"], "username": "ruan", "password": "secret-pass"},
    )
    assert signed.status_code == 200
    assert signed.json()["business_name"] == "Northwind"
    assert "sqlite" not in signed.text
    cookies = _set_cookies(signed)
    assert any(PHONE_COOKIE in item for item in cookies)
    assert any("flow_phone_session=" in item for item in cookies)


def _set_cookies(response) -> list[str]:
    headers = response.headers
    if hasattr(headers, "get_list"):
        found = headers.get_list("set-cookie")
        if found:
            return found
    raw = headers.get("set-cookie")
    return [raw] if raw else []


def test_signing_in_closes_the_computer_and_keeps_the_phone(tmp_path, monkeypatch):
    monkeypatch.setenv("LEDGERFLOW_HOSTED_REGISTRY", str(tmp_path / "registry.sqlite"))
    from app import hosted_tenants as tenants

    tenants._ENGINES.clear()
    url = _books(tmp_path / "books.sqlite")
    invited = publish_invite("Northwind", url)
    assert invite_watch_status(invited["watch"])["opened"] is False

    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from starlette.requests import Request
    from starlette.responses import Response

    from app.api.hosted import PHONE_COOKIE, PHONE_SESSION_COOKIE, attach_phone_memory, router

    scope = {
        "type": "http",
        "http_version": "1.1",
        "method": "GET",
        "scheme": "http",
        "path": "/m/",
        "raw_path": b"/m/",
        "query_string": f"business={invited['business_code']}".encode(),
        "headers": [(b"x-forwarded-proto", b"https")],
        "client": ("127.0.0.1", 123),
        "server": ("flow-phone-books.fly.dev", 443),
    }
    page = Response()
    attach_phone_memory(Request(scope), page)
    opened = invite_watch_status(invited["watch"])
    assert opened["opened"] is True
    assert "sqlite" not in str(opened)
    cookie = page.headers["set-cookie"]
    assert f"{PHONE_COOKIE}={invited['business_code']}" in cookie
    assert "Secure" in cookie

    again = publish_invite("Northwind", url)
    assert invite_watch_status(again["watch"])["opened"] is False

    app = FastAPI()
    app.include_router(router, prefix="/api")
    client = TestClient(app)
    signed = client.post(
        "/api/hosted/login",
        json={"business_code": invited["business_code"], "username": "ruan", "password": "secret-pass"},
    )
    assert signed.status_code == 200
    body = signed.json()
    assert body["username"] == "ruan"
    assert url not in signed.text
    assert "database_url" not in signed.text
    cookies = _set_cookies(signed)
    assert any(item.startswith(f"{PHONE_COOKIE}=") for item in cookies)
    assert any(item.startswith(f"{PHONE_SESSION_COOKIE}=") for item in cookies)
    assert invite_watch_status(again["watch"])["opened"] is True

    kept = client.get("/api/hosted/session")
    assert kept.status_code == 200
    session = kept.json()
    assert session["username"] == "ruan"
    assert session["business_code"] == invited["business_code"]
    assert session["token"]
    assert url not in kept.text
    assert "database_url" not in kept.text

    empty = TestClient(app).get("/api/hosted/session")
    assert empty.status_code == 200
    assert empty.json()["token"] == ""
    assert empty.json()["username"] == ""

    third = publish_invite("Northwind", url)
    assert invite_watch_status(third["watch"])["opened"] is False
    announced = client.post("/api/hosted/announce")
    assert announced.status_code == 200
    assert announced.json()["ok"] is True
    assert invite_watch_status(third["watch"])["opened"] is True

    stranger = TestClient(app)
    quiet = stranger.post("/api/hosted/announce")
    assert quiet.json()["ok"] is True
    fourth = publish_invite("Northwind", url)
    stranger.post(
        "/api/hosted/announce",
        headers={"Authorization": "Bearer not-a-session"},
    )
    assert invite_watch_status(fourth["watch"])["opened"] is False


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
