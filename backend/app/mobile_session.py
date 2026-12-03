"""In-memory cloud session for a phone. The database key is not written to disk."""

from __future__ import annotations

import hashlib
import threading
from contextvars import ContextVar

from sqlalchemy import text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from app.cloud_link_store import postgres_url
from app.database import make_engine

mobile_engine: ContextVar[Engine | None] = ContextVar("flow_mobile_engine", default=None)

_LOCK = threading.Lock()
_SESSIONS: dict[str, Engine] = {}
_INSTALLED = False


class MobileSessionError(Exception):
    """A message that is safe to show on the phone."""


def _token_key(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def reset_for_tests() -> None:
    with _LOCK:
        engines = list(_SESSIONS.values())
        _SESSIONS.clear()
    for engine in engines:
        engine.dispose()


def _check_host(host: str, user: str, port: int) -> None:
    if not host or "://" in host or "/" in host or "@" in host or any(ch.isspace() for ch in host):
        raise MobileSessionError("The database address is not usable.")
    if not user or any(ch.isspace() for ch in user) or "@" in user:
        raise MobileSessionError("The database user is not usable.")
    if port < 1 or port > 65535:
        raise MobileSessionError("The database port is not usable.")


def open_from_computer(token: str) -> None:
    """Open the phone session with the database key that already lives on this computer."""
    from app.cloud_link_store import connection_parts, load

    parts = connection_parts(load())
    if parts is None:
        raise MobileSessionError("Link Supabase on this computer first.")
    user, password, host, port = parts
    open_session(token, user=user, password=password, host=host, port=port)


def open_session(token: str, *, user: str, password: str, host: str, port: int) -> None:
    if not token:
        raise MobileSessionError("Sign in to Flow before opening the database.")
    if not password:
        raise MobileSessionError("The database key is missing. Press Link Supabase again.")
    _check_host(host, user, port)
    url = postgres_url(user, password, host, port)
    engine = make_engine(url)
    try:
        with engine.connect() as conn:
            conn.execute(text("select 1"))
    except Exception as exc:
        engine.dispose()
        raise MobileSessionError("Flow could not open that Supabase database.") from exc
    engine.flow_sync_role = "mobile"
    _adopt(token, engine)


def adopt_engine(token: str, engine: Engine) -> None:
    """Tests bind a local engine. The phone path uses open_session."""
    engine.flow_sync_role = "mobile"
    _adopt(token, engine)


def _adopt(token: str, engine: Engine) -> None:
    key = _token_key(token)
    with _LOCK:
        previous = _SESSIONS.pop(key, None)
        _SESSIONS[key] = engine
    if previous is not None and previous is not engine:
        previous.dispose()


def engine_for_token(token: str) -> Engine | None:
    if not token:
        return None
    with _LOCK:
        return _SESSIONS.get(_token_key(token))


def session_is_open(token: str) -> bool:
    return engine_for_token(token) is not None


def close_session(token: str) -> None:
    if not token:
        return
    key = _token_key(token)
    with _LOCK:
        engine = _SESSIONS.pop(key, None)
    if engine is not None:
        engine.dispose()


def _capture_clocks(session: Session, _flush_context) -> None:
    if not session.info.get("mobile_cloud"):
        return
    from app.services.cloud_sync import _identity_pk, _now, _object_stamp, _pk_json

    stamp = _now()
    rows = []
    seen: set[int] = set()
    for obj, op in (
        *((item, "delete") for item in session.deleted),
        *((item, "upsert") for item in session.new),
        *((item, "upsert") for item in session.dirty),
    ):
        if id(obj) in seen:
            continue
        if op == "upsert" and obj in session.deleted:
            continue
        if obj in session.dirty and obj not in session.new and not session.is_modified(obj, include_collections=False):
            continue
        pk = _identity_pk(obj)
        table = getattr(obj, "__table__", None)
        if pk is None or table is None or table.name == "flow_row_clock":
            continue
        seen.add(id(obj))
        rows.append(
            {
                "table_name": table.name,
                "pk": _pk_json(pk),
                "stamp": _object_stamp(obj, stamp),
                "op": "delete" if op == "delete" else "upsert",
            }
        )
    if not rows:
        return
    session.info["_mobile_clocks"] = rows
    try:
        session.info["_mobile_bind"] = session.get_bind()
    except Exception:
        session.info.pop("_mobile_clocks", None)


def _write_clocks(session: Session) -> None:
    rows = session.info.pop("_mobile_clocks", None)
    bind = session.info.pop("_mobile_bind", None)
    if not rows or bind is None:
        return
    from app.services.cloud_sync import _write_clock

    try:
        with bind.begin() as conn:
            for row in rows:
                _write_clock(conn, row["table_name"], row["pk"], row["stamp"], "mobile", row["op"])
    except Exception:
        return


def _drop_clocks(session: Session) -> None:
    session.info.pop("_mobile_clocks", None)
    session.info.pop("_mobile_bind", None)


def install_clock_hooks() -> None:
    global _INSTALLED
    if _INSTALLED:
        return
    from sqlalchemy.event import listen

    listen(Session, "after_flush", _capture_clocks)
    listen(Session, "after_commit", _write_clocks)
    listen(Session, "after_rollback", _drop_clocks)
    _INSTALLED = True


install_clock_hooks()
