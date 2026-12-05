"""Clients linked from the public phone site.

The phone asks for a code. The computer sends that client's database to this
host. The password stays here. Sign-in is the business code plus the Flow user.
"""

from __future__ import annotations

import os
import secrets
import sqlite3
import threading
from contextvars import ContextVar
from datetime import datetime, timedelta
from pathlib import Path

from sqlalchemy import text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import sessionmaker

from app.config import DATA_DIR
from app.database import make_engine
from app.security import hash_token, session_expiry

hosted_engine: ContextVar[Engine | None] = ContextVar("hosted_engine", default=None)

_LOCK = threading.Lock()
_ENGINES: dict[int, Engine] = {}
_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
_PAIR_MINUTES = 15


class HostedLinkError(Exception):
    def __init__(self, message: str, status: int = 400) -> None:
        super().__init__(message)
        self.message = message
        self.status = status


def _registry_file() -> Path:
    override = os.environ.get("LEDGERFLOW_HOSTED_REGISTRY", "").strip()
    if override:
        return Path(override)
    return DATA_DIR / "hosted-tenants.sqlite"


def _connect() -> sqlite3.Connection:
    path = _registry_file()
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS tenants (
            id INTEGER PRIMARY KEY,
            business_code TEXT NOT NULL UNIQUE,
            business_name TEXT NOT NULL,
            database_url TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS pairs (
            id TEXT PRIMARY KEY,
            code TEXT NOT NULL UNIQUE,
            status TEXT NOT NULL,
            business_code TEXT,
            business_name TEXT,
            expires_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS hosted_sessions (
            token_hash TEXT PRIMARY KEY,
            tenant_id INTEGER NOT NULL,
            expires_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS invite_watches (
            id TEXT PRIMARY KEY,
            business_code TEXT NOT NULL,
            opened_at TEXT,
            expires_at TEXT NOT NULL
        )
        """
    )
    return conn


def _code(length: int) -> str:
    return "".join(secrets.choice(_ALPHABET) for _ in range(length))


def _clean_code(raw: str) -> str:
    return "".join(ch for ch in (raw or "").upper() if ch.isalnum())


def _now() -> datetime:
    return datetime.utcnow()


def _stamp(value: datetime) -> str:
    return value.strftime("%Y-%m-%dT%H:%M:%S")


def _parse(value: str) -> datetime:
    return datetime.strptime(value, "%Y-%m-%dT%H:%M:%S")


def start_pair() -> dict:
    expires = _now() + timedelta(minutes=_PAIR_MINUTES)
    pair_id = secrets.token_urlsafe(18)
    with _LOCK:
        conn = _connect()
        try:
            for _ in range(8):
                code = _code(6)
                try:
                    conn.execute(
                        "INSERT INTO pairs (id, code, status, expires_at) VALUES (?, ?, 'waiting', ?)",
                        (pair_id, code, _stamp(expires)),
                    )
                    conn.commit()
                    return {"id": pair_id, "code": code, "expires_at": _stamp(expires)}
                except sqlite3.IntegrityError:
                    conn.rollback()
                    continue
        finally:
            conn.close()
    raise HostedLinkError("Could not start a link code. Try again.")


def pair_status(pair_id: str) -> dict:
    conn = _connect()
    try:
        row = conn.execute("SELECT * FROM pairs WHERE id = ?", (pair_id,)).fetchone()
    finally:
        conn.close()
    if row is None:
        raise HostedLinkError("This link has expired. Start again on the phone.", 404)
    status = row["status"]
    if status == "waiting" and _parse(row["expires_at"]) <= _now():
        status = "expired"
    return {
        "id": row["id"],
        "status": status,
        "business_code": row["business_code"] or "",
        "business_name": row["business_name"] or "",
    }


def _allowed_database(url: str) -> bool:
    if url.startswith("postgresql://") or url.startswith("postgresql+psycopg://"):
        return True
    return bool(os.environ.get("PYTEST_CURRENT_TEST")) and url.startswith("sqlite")


def _require_flow_users(url: str) -> None:
    engine = make_engine(url)
    try:
        with engine.connect() as conn:
            count = conn.execute(text("SELECT COUNT(*) FROM app_users")).scalar()
    except Exception as exc:
        raise HostedLinkError(
            "This computer's database could not be opened. Link Supabase on the computer first."
        ) from exc
    finally:
        engine.dispose()
    if not count:
        raise HostedLinkError("Create the Flow sign-in on the computer first.")


def complete_pair(code: str, business_name: str, database_url: str) -> dict:
    cleaned = _clean_code(code)
    name = " ".join((business_name or "").split())
    url = (database_url or "").strip()
    if len(cleaned) < 6:
        raise HostedLinkError("Enter the code shown on the phone.")
    if not name or len(name) > 80:
        raise HostedLinkError("Enter the business name.")
    if not _allowed_database(url):
        raise HostedLinkError("This computer has no Supabase database to link.")
    _require_flow_users(url)
    with _LOCK:
        conn = _connect()
        try:
            row = conn.execute("SELECT * FROM pairs WHERE code = ?", (cleaned,)).fetchone()
            if row is None or row["status"] != "waiting":
                raise HostedLinkError("That code is not waiting. Start again on the phone.")
            if _parse(row["expires_at"]) <= _now():
                conn.execute("UPDATE pairs SET status = 'expired' WHERE id = ?", (row["id"],))
                conn.commit()
                raise HostedLinkError("That code has expired. Start again on the phone.")
            business_code = _fresh_business_code(conn)
            conn.execute(
                """
                INSERT INTO tenants (business_code, business_name, database_url, created_at)
                VALUES (?, ?, ?, ?)
                """,
                (business_code, name, url, _stamp(_now())),
            )
            conn.execute(
                """
                UPDATE pairs
                SET status = 'linked', business_code = ?, business_name = ?
                WHERE id = ?
                """,
                (business_code, name, row["id"]),
            )
            conn.commit()
            return {
                "business_code": business_code,
                "business_name": name,
                "pair_id": row["id"],
            }
        finally:
            conn.close()


def publish_invite(business_name: str, database_url: str) -> dict:
    """Register this computer's database and return the business code the phone keeps.

    The same database keeps the same code, so scanning again does not create a second business.
    """
    name = " ".join((business_name or "").split())[:80]
    url = (database_url or "").strip()
    if not name:
        raise HostedLinkError("Enter the business name.")
    if not _allowed_database(url):
        raise HostedLinkError("This computer has no Supabase database to link.")
    _require_flow_users(url)
    with _LOCK:
        conn = _connect()
        try:
            existing = conn.execute("SELECT * FROM tenants WHERE database_url = ?", (url,)).fetchone()
            if existing is not None:
                business_code = existing["business_code"]
                if existing["business_name"] != name:
                    conn.execute(
                        "UPDATE tenants SET business_name = ? WHERE id = ?",
                        (name, existing["id"]),
                    )
            else:
                business_code = _fresh_business_code(conn)
                conn.execute(
                    """
                    INSERT INTO tenants (business_code, business_name, database_url, created_at)
                    VALUES (?, ?, ?, ?)
                    """,
                    (business_code, name, url, _stamp(_now())),
                )
            watch = _insert_watch(conn, business_code)
            conn.commit()
            return {"business_code": business_code, "business_name": name, "watch": watch}
        finally:
            conn.close()


def _insert_watch(conn: sqlite3.Connection, business_code: str) -> str:
    watch_id = secrets.token_urlsafe(18)
    expires = _now() + timedelta(minutes=_PAIR_MINUTES)
    conn.execute(
        "INSERT INTO invite_watches (id, business_code, opened_at, expires_at) VALUES (?, ?, NULL, ?)",
        (watch_id, business_code, _stamp(expires)),
    )
    return watch_id


def mark_business_opened(business_code: str) -> None:
    """The phone reached this business. Close every scan the computer is still showing."""
    cleaned = _clean_code(business_code)
    if not cleaned:
        return
    now = _now()
    with _LOCK:
        conn = _connect()
        try:
            conn.execute(
                """
                UPDATE invite_watches
                SET opened_at = ?
                WHERE business_code = ? AND opened_at IS NULL AND expires_at > ?
                """,
                (_stamp(now), cleaned, _stamp(now)),
            )
            conn.commit()
        finally:
            conn.close()


def phone_session(token: str) -> dict | None:
    """The sign-in kept in the phone cookie. Empty when the cookie is missing or finished."""
    if not token:
        return None
    conn = _connect()
    try:
        row = conn.execute(
            """
            SELECT tenants.business_code, tenants.business_name, tenants.id, tenants.database_url,
                   hosted_sessions.expires_at
            FROM hosted_sessions
            JOIN tenants ON tenants.id = hosted_sessions.tenant_id
            WHERE hosted_sessions.token_hash = ?
            """,
            (hash_token(token),),
        ).fetchone()
    finally:
        conn.close()
    if row is None or _parse(row["expires_at"]) <= _now():
        return None
    from app.models import AppUser, AuthSession

    engine = engine_for_tenant(int(row["id"]), row["database_url"])
    db = sessionmaker(bind=engine)()
    try:
        sess = (
            db.query(AuthSession)
            .filter(
                AuthSession.token_hash == hash_token(token),
                AuthSession.revoked.is_(False),
                AuthSession.expires_at > datetime.utcnow(),
            )
            .first()
        )
        if sess is None:
            return None
        user = db.query(AppUser).filter(AppUser.id == sess.user_id).first()
        if user is None:
            return None
        return {
            "token": token,
            "username": user.username,
            "business_code": row["business_code"],
            "business_name": row["business_name"],
        }
    finally:
        db.close()


def note_phone_opened(watch_id: str) -> dict:
    """The phone stored the business code. The computer is waiting on this row."""
    watch_id = (watch_id or "").strip()
    if not watch_id:
        raise HostedLinkError("This link has expired. Scan the code again.", 404)
    with _LOCK:
        conn = _connect()
        try:
            row = conn.execute("SELECT * FROM invite_watches WHERE id = ?", (watch_id,)).fetchone()
            if row is None or _parse(row["expires_at"]) <= _now():
                raise HostedLinkError("This link has expired. Scan the code again.", 404)
            if not row["opened_at"]:
                conn.execute(
                    "UPDATE invite_watches SET opened_at = ? WHERE id = ?",
                    (_stamp(_now()), watch_id),
                )
                conn.commit()
        finally:
            conn.close()
    return invite_watch_status(watch_id)


def invite_watch_status(watch_id: str) -> dict:
    conn = _connect()
    try:
        row = conn.execute(
            """
            SELECT invite_watches.opened_at, invite_watches.expires_at,
                   tenants.business_code, tenants.business_name
            FROM invite_watches
            JOIN tenants ON tenants.business_code = invite_watches.business_code
            WHERE invite_watches.id = ?
            """,
            ((watch_id or "").strip(),),
        ).fetchone()
    finally:
        conn.close()
    if row is None:
        raise HostedLinkError("This link has expired. Scan the code again.", 404)
    expired = not row["opened_at"] and _parse(row["expires_at"]) <= _now()
    return {
        "opened": bool(row["opened_at"]),
        "expired": expired,
        "business_code": row["business_code"],
        "business_name": row["business_name"],
    }


def _fresh_business_code(conn: sqlite3.Connection) -> str:
    for _ in range(8):
        code = _code(6)
        found = conn.execute("SELECT 1 FROM tenants WHERE business_code = ?", (code,)).fetchone()
        if found is None:
            return code
    raise HostedLinkError("Could not make a business code. Try again.")


def _tenant_by_code(business_code: str) -> sqlite3.Row | None:
    cleaned = _clean_code(business_code)
    conn = _connect()
    try:
        return conn.execute("SELECT * FROM tenants WHERE business_code = ?", (cleaned,)).fetchone()
    finally:
        conn.close()


def public_business(business_code: str) -> dict | None:
    """The phone may remember this code. The database address stays on the host."""
    tenant = _tenant_by_code(business_code)
    if tenant is None:
        return None
    return {
        "business_code": tenant["business_code"],
        "business_name": tenant["business_name"],
    }


def engine_for_tenant(tenant_id: int, database_url: str) -> Engine:
    with _LOCK:
        engine = _ENGINES.get(tenant_id)
        if engine is None:
            engine = make_engine(database_url)
            _ENGINES[tenant_id] = engine
        return engine


def engine_for_token(token: str) -> Engine | None:
    if not token:
        return None
    conn = _connect()
    try:
        row = conn.execute(
            """
            SELECT tenants.id, tenants.database_url, hosted_sessions.expires_at
            FROM hosted_sessions
            JOIN tenants ON tenants.id = hosted_sessions.tenant_id
            WHERE hosted_sessions.token_hash = ?
            """,
            (hash_token(token),),
        ).fetchone()
    finally:
        conn.close()
    if row is None or _parse(row["expires_at"]) <= _now():
        return None
    return engine_for_tenant(int(row["id"]), row["database_url"])


def remember_session(token: str, business_code: str) -> None:
    tenant = _tenant_by_code(business_code)
    if tenant is None:
        raise HostedLinkError("That business code is not linked.")
    expires = session_expiry()
    conn = _connect()
    try:
        conn.execute(
            "INSERT OR REPLACE INTO hosted_sessions (token_hash, tenant_id, expires_at) VALUES (?, ?, ?)",
            (hash_token(token), int(tenant["id"]), _stamp(expires)),
        )
        conn.commit()
    finally:
        conn.close()


def login_tenant(business_code: str, username: str, password: str, user_agent: str | None) -> dict:
    from app.api.auth import _create_session
    from app.models import AppUser
    from app.security import verify_password

    tenant = _tenant_by_code(business_code)
    if tenant is None:
        raise HostedLinkError("Unknown business or sign-in.", 401)
    engine = engine_for_tenant(int(tenant["id"]), tenant["database_url"])
    db = sessionmaker(bind=engine)()
    try:
        user = db.query(AppUser).filter(AppUser.username == (username or "").strip()).first()
        if user is None or not verify_password(password or "", user.password_hash):
            raise HostedLinkError("Unknown business or sign-in.", 401)
        token = _create_session(db, user, user_agent)
        signed_in = user.username
        user_id = user.id
    finally:
        db.close()
    remember_session(token, tenant["business_code"])
    mark_business_opened(tenant["business_code"])
    return {
        "token": token,
        "username": signed_in,
        "user_id": user_id,
        "business_code": tenant["business_code"],
        "business_name": tenant["business_name"],
        "message": "Logged in.",
        "is_guest": False,
    }
