"""Local file stays the working database. Supabase gets changed rows only.

Requests never wait on the cloud. Sign-in reserves the next quote, invoice,
RFQ, and project ids, then opens the local books. A background pass pushes the
change list and, after one quiet repair, pulls only rows the other PC has
changed. Log out pushes that same list and does not walk every table.

A local row is removed only when the cloud recorded a newer delete. The old
catch-up wipe, which dropped local rows the cloud had not seen, runs only when
this PC has no books yet. If both PCs changed the same row, the local copy is
held and neither side is deleted until someone chooses.
"""

from __future__ import annotations

import json
import logging
import os
import sys
import threading
import time
import zlib
from datetime import datetime, timezone
from decimal import Decimal

from sqlalchemy import event, inspect, select, text
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Mapped, Session, mapped_column
from sqlalchemy import Integer, String, Text

from app.database import Base, make_engine
from app.services.cloud_copy import _row, ident

logger = logging.getLogger(__name__)

SYNC_INTERVAL_SECONDS = 600
_BLOCK = 1000
_NUMBER_BLOCK = 20
_HIGH = 900_000_000
_HIGH_SPAN = 100_000
_NUMBER_KINDS = ("quote", "invoice", "rfq")
OFFLINE_MESSAGE = "This PC is offline. Changes stay here until the next sync."
GENERIC_MESSAGE = "Cloud sync did not finish. Changes stay on this PC until the next sync."

SKIP_TABLES = {
    "auth_sessions",
    "webauthn_credentials",
    "flow_changes",
    "flow_row_clock",
    "flow_id_counter",
    "flow_number_reserve",
    "flow_sync_state",
    "flow_device_link",
}

_LOCK = threading.Lock()
_NUMBER_LOCK = threading.Lock()
_STOP = False
_STARTED = False
_SYNCING = False
_ACCEPT = False
_CLOUD_SCHEMA = False
_DEVICE: dict[str, str] = {}
_READY: set[tuple[int, str]] = set()
_LOG_ENGINES: set[int] = set()
# Tests insert a row here, after sync has started and before this table is scanned.
_RECONCILE_PROBE = None


class FlowChange(Base):
    __tablename__ = "flow_changes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    table_name: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    pk: Mapped[str] = mapped_column(String(400), nullable=False)
    op: Mapped[str] = mapped_column(String(16), nullable=False)
    changed_at: Mapped[str] = mapped_column(String(19), nullable=False)
    device_id: Mapped[str] = mapped_column(String(80), nullable=False, default="")
    state: Mapped[str] = mapped_column(String(16), nullable=False, default="pending", index=True)


class FlowRowClock(Base):
    __tablename__ = "flow_row_clock"

    table_name: Mapped[str] = mapped_column(String(80), primary_key=True)
    pk: Mapped[str] = mapped_column(String(400), primary_key=True)
    updated_at: Mapped[str] = mapped_column(String(19), nullable=False)
    device_id: Mapped[str] = mapped_column(String(80), nullable=False, default="")
    op: Mapped[str] = mapped_column(String(16), nullable=False, default="upsert")


class FlowIdCounter(Base):
    __tablename__ = "flow_id_counter"

    table_name: Mapped[str] = mapped_column(String(80), primary_key=True)
    next_id: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    claim_end: Mapped[int] = mapped_column(Integer, nullable=False, default=0)


class FlowSyncState(Base):
    __tablename__ = "flow_sync_state"

    key: Mapped[str] = mapped_column(String(80), primary_key=True)
    value: Mapped[str] = mapped_column(Text, nullable=False, default="")


class FlowNumberReserve(Base):
    """Next printable number each kind may use. A device takes a short block."""

    __tablename__ = "flow_number_reserve"

    kind: Mapped[str] = mapped_column(String(40), primary_key=True)
    next_value: Mapped[int] = mapped_column(Integer, nullable=False, default=1)


def as_stamp(value, fallback: str | None = None) -> str:
    """UTC stamp that sorts correctly as text."""
    if isinstance(value, datetime):
        if value.tzinfo is not None:
            value = value.astimezone(timezone.utc).replace(tzinfo=None)
        return value.strftime("%Y-%m-%dT%H:%M:%S")
    if isinstance(value, str):
        text_value = value.strip()
        if text_value.endswith("Z"):
            text_value = text_value[:-1]
        if len(text_value) >= 19 and text_value[4] == "-" and text_value[7] == "-":
            if text_value[10] == " ":
                text_value = text_value[:10] + "T" + text_value[11:]
            if text_value[10] == "T":
                return text_value[:19]
    if fallback is not None:
        return fallback
    return datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%S")


def _now() -> str:
    return datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%S")


def _testing() -> bool:
    return bool(os.environ.get("PYTEST_CURRENT_TEST")) or "pytest" in sys.modules


def _jsonable(value):
    if isinstance(value, datetime):
        return as_stamp(value)
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, bytes):
        return value.hex()
    if isinstance(value, (int, float, str, bool)) or value is None:
        return value
    return str(value)


def _pk_json(pk: dict) -> str:
    clean = {key: _jsonable(value) for key, value in pk.items()}
    return json.dumps(clean, sort_keys=True, separators=(",", ":"), default=str)


def _load_pk(raw: str) -> dict:
    data = json.loads(raw)
    return data if isinstance(data, dict) else {}


def enable_change_log(engine: Engine) -> None:
    """This engine has the sync tables. Listeners must not inspect during flush."""
    _LOG_ENGINES.add(id(engine))


def accept_user_changes() -> None:
    """Start recording after startup seed. Earlier flushes are not user work."""
    global _ACCEPT
    from app.database import engine

    enable_change_log(engine)
    _ACCEPT = True


def syncing() -> bool:
    return _SYNCING


def _device_id(explicit: str | None = None) -> str:
    if explicit:
        return explicit
    if _testing():
        return "test-device"
    cached = _DEVICE.get("id")
    if cached:
        return cached
    from app.cloud_link_store import device_id

    current = device_id()
    _DEVICE["id"] = current
    return current


def _high_base(device: str) -> int:
    slot = zlib.crc32(device.encode("utf-8")) % 1000
    return _HIGH + slot * _HIGH_SPAN


def _sync_tables():
    from app.modules.registry import import_module_models

    import_module_models()
    tables = []
    for table in Base.metadata.sorted_tables:
        if table.name in SKIP_TABLES or not ident(table.name):
            continue
        if not table.primary_key or not list(table.primary_key.columns):
            continue
        tables.append(table)
    return tables


def _table_map():
    return {table.name: table for table in _sync_tables()}


def _table_ready(bind, name: str) -> bool:
    key = (id(bind), name)
    if key in _READY:
        return True
    try:
        names = set(inspect(bind).get_table_names())
    except Exception:
        return False
    if name in names:
        _READY.add(key)
        return True
    return False


def _single_int_pk(table):
    columns = list(table.primary_key.columns)
    if len(columns) != 1 or not isinstance(columns[0].type, Integer):
        return None
    return columns[0]


def _row_stamp(table, row, fallback: str) -> str:
    data = row if isinstance(row, dict) else dict(row)
    for name in ("updated_at", "created_at", "uploaded_at"):
        if name in table.c and data.get(name) is not None:
            return as_stamp(data.get(name), fallback)
    return fallback


def _object_stamp(obj, fallback: str) -> str:
    for name in ("updated_at", "created_at", "uploaded_at"):
        value = getattr(obj, name, None)
        if value is not None:
            return as_stamp(value, fallback)
    return fallback


def _identity_pk(obj) -> dict | None:
    table = getattr(obj, "__table__", None)
    if table is None or table.name in SKIP_TABLES or not table.primary_key:
        return None
    columns = list(table.primary_key.columns)
    identity = inspect(obj).identity
    if identity and len(identity) == len(columns):
        return {column.name: identity[index] for index, column in enumerate(columns)}
    pk = {}
    for column in columns:
        value = getattr(obj, column.key, None)
        if value is None:
            return None
        pk[column.name] = value
    return pk


def _state_get(conn: Connection, key: str) -> str:
    if not _table_ready(conn.engine, "flow_sync_state"):
        return ""
    value = conn.execute(
        text("SELECT value FROM flow_sync_state WHERE key = :key"),
        {"key": key},
    ).scalar()
    return value if isinstance(value, str) else ""


def _state_set(conn: Connection, key: str, value: str) -> None:
    if conn.dialect.name == "postgresql":
        stmt = pg_insert(FlowSyncState.__table__).values(key=key, value=value)
    else:
        stmt = sqlite_insert(FlowSyncState.__table__).values(key=key, value=value)
    stmt = stmt.on_conflict_do_update(index_elements=["key"], set_={"value": value})
    conn.execute(stmt)


def _catchup_done(conn: Connection) -> bool:
    return _state_get(conn, "catchup_done") == "1"


def _insert_for(conn: Connection, table):
    if conn.dialect.name == "postgresql":
        return pg_insert(table)
    return sqlite_insert(table)


def _upsert(conn: Connection, table, payload: dict) -> None:
    pk_names = [column.name for column in table.primary_key.columns]
    stmt = _insert_for(conn, table).values(**payload)
    updates = {key: stmt.excluded[key] for key in payload if key not in pk_names}
    if updates:
        stmt = stmt.on_conflict_do_update(index_elements=pk_names, set_=updates)
    else:
        stmt = stmt.on_conflict_do_nothing(index_elements=pk_names)
    conn.execute(stmt)


def _delete_where(conn: Connection, table, pk: dict) -> None:
    stmt = table.delete()
    for key, value in pk.items():
        stmt = stmt.where(table.c[key] == value)
    conn.execute(stmt)


def _payload(table, mapping) -> dict:
    data = dict(mapping)
    return _row(list(table.columns), set(data), data)


def _raise_sequence(conn: Connection, table_name: str, seq: int) -> None:
    if conn.dialect.name != "sqlite" or seq < 1:
        return
    try:
        conn.execute(
            text(
                "INSERT INTO sqlite_sequence (name, seq) VALUES (:name, :seq) "
                "ON CONFLICT(name) DO UPDATE SET seq = MAX(seq, excluded.seq)"
            ),
            {"name": table_name, "seq": seq},
        )
    except Exception:
        return


def _assign_id(conn: Connection, table_name: str, device: str) -> int | None:
    """Hand out an id from this PC's block. Before the first catch-up, use a high band."""
    if id(conn.engine) not in _LOG_ENGINES:
        return None

    def take() -> int | None:
        # Do not use RETURNING here. It runs during flush and can swallow the row insert.
        result = conn.execute(
            text(
                "UPDATE flow_id_counter SET next_id = next_id + 1 "
                "WHERE table_name = :name AND next_id < claim_end"
            ),
            {"name": table_name},
        )
        if result.rowcount != 1:
            return None
        nxt = conn.execute(
            text("SELECT next_id FROM flow_id_counter WHERE table_name = :name"),
            {"name": table_name},
        ).scalar()
        if nxt is None:
            return None
        return int(nxt) - 1

    assigned = take()
    if assigned is not None:
        return assigned
    if _catchup_done(conn):
        return None
    base = _high_base(device)
    existing = conn.execute(
        text("SELECT next_id, claim_end FROM flow_id_counter WHERE table_name = :name"),
        {"name": table_name},
    ).first()
    if existing and int(existing[0]) >= _HIGH:
        return None
    if existing:
        conn.execute(
            text(
                "UPDATE flow_id_counter SET next_id = :start, claim_end = :end "
                "WHERE table_name = :name AND next_id < :high"
            ),
            {"start": base + 1, "end": base + _HIGH_SPAN, "name": table_name, "high": _HIGH},
        )
    else:
        conn.execute(
            text(
                "INSERT INTO flow_id_counter (table_name, next_id, claim_end) "
                "VALUES (:name, :start, :end)"
            ),
            {"name": table_name, "start": base + 1, "end": base + _HIGH_SPAN},
        )
    return take()


def _max_normal_id(conn: Connection, table) -> int:
    column = _single_int_pk(table)
    if column is None or not _table_ready(conn.engine, table.name):
        return 0
    value = conn.execute(select(column).where(column < _HIGH).order_by(column.desc()).limit(1)).scalar()
    return int(value or 0)


def _needs_claim(conn: Connection, table_name: str) -> bool:
    row = conn.execute(
        text("SELECT next_id, claim_end FROM flow_id_counter WHERE table_name = :name"),
        {"name": table_name},
    ).first()
    if not row:
        return True
    nxt, end = int(row[0]), int(row[1])
    return not (nxt < end and nxt < _HIGH)


def _claim_blocks(local: Engine, cloud: Engine, only: set[str] | None = None) -> None:
    local_names = set(inspect(local).get_table_names())
    cloud_names = set(inspect(cloud).get_table_names())
    tables = [
        table
        for table in _sync_tables()
        if _single_int_pk(table) is not None and table.name in local_names and table.name in cloud_names
        and (only is None or table.name in only)
    ]
    with local.connect() as local_conn:
        needed = [table for table in tables if _needs_claim(local_conn, table.name)]
    for table in needed:
        with local.connect() as local_conn:
            floor = _max_normal_id(local_conn, table)
        with cloud.connect() as cloud_conn:
            floor = max(floor, _max_normal_id(cloud_conn, table))
        start = end = None
        for _ in range(2):
            try:
                with cloud.begin() as conn:
                    if conn.dialect.name == "postgresql":
                        current = conn.execute(
                            text(
                                "SELECT next_id FROM flow_id_counter "
                                "WHERE table_name = :name FOR UPDATE"
                            ),
                            {"name": table.name},
                        ).first()
                    else:
                        current = conn.execute(
                            text("SELECT next_id FROM flow_id_counter WHERE table_name = :name"),
                            {"name": table.name},
                        ).first()
                    nxt = int(current[0]) if current and current[0] is not None else 0
                    start = max(nxt, floor + 1)
                    end = start + _BLOCK
                    if current:
                        conn.execute(
                            text(
                                "UPDATE flow_id_counter SET next_id = :end, claim_end = 0 "
                                "WHERE table_name = :name"
                            ),
                            {"end": end, "name": table.name},
                        )
                    else:
                        conn.execute(
                            text(
                                "INSERT INTO flow_id_counter (table_name, next_id, claim_end) "
                                "VALUES (:name, :end, 0)"
                            ),
                            {"name": table.name, "end": end},
                        )
                break
            except Exception:
                start = end = None
                continue
        if start is None or end is None:
            continue
        with local.begin() as conn:
            row = conn.execute(
                text("SELECT next_id, claim_end FROM flow_id_counter WHERE table_name = :name"),
                {"name": table.name},
            ).first()
            if row and int(row[0]) < int(row[1]) and int(row[0]) < _HIGH:
                continue
            if row:
                conn.execute(
                    text(
                        "UPDATE flow_id_counter SET next_id = :start, claim_end = :end "
                        "WHERE table_name = :name"
                    ),
                    {"start": start, "end": end, "name": table.name},
                )
            else:
                conn.execute(
                    text(
                        "INSERT INTO flow_id_counter (table_name, next_id, claim_end) "
                        "VALUES (:name, :start, :end)"
                    ),
                    {"name": table.name, "start": start, "end": end},
                )
            _raise_sequence(conn, table.name, start - 1)


def _write_clock(conn: Connection, table_name: str, pk: str, stamp: str, device: str, op: str) -> None:
    payload = {
        "table_name": table_name,
        "pk": pk,
        "updated_at": stamp,
        "device_id": device,
        "op": op,
    }
    stmt = _insert_for(conn, FlowRowClock.__table__).values(**payload)
    stmt = stmt.on_conflict_do_update(
        index_elements=["table_name", "pk"],
        set_={"updated_at": stamp, "device_id": device, "op": op},
    )
    conn.execute(stmt)


def _delete_clocks(conn: Connection, table_name: str) -> dict[str, str]:
    """Cloud pk -> delete stamp. Only an explicit delete may remove a local row."""
    if not _table_ready(conn.engine, "flow_row_clock"):
        return {}
    rows = conn.execute(
        text(
            "SELECT pk, updated_at FROM flow_row_clock "
            "WHERE table_name = :table_name AND op = 'delete'"
        ),
        {"table_name": table_name},
    ).mappings()
    return {row["pk"]: as_stamp(row["updated_at"], "") for row in rows}


def _read_clock(conn: Connection, table_name: str, pk: str):
    if not _table_ready(conn.engine, "flow_row_clock"):
        return None
    return (
        conn.execute(
            text(
                "SELECT updated_at, device_id, op FROM flow_row_clock "
                "WHERE table_name = :table_name AND pk = :pk"
            ),
            {"table_name": table_name, "pk": pk},
        )
        .mappings()
        .first()
    )


def _pk_stamps(conn: Connection, table) -> dict[str, tuple[dict, str]]:
    columns = list(table.primary_key.columns)
    stamp_col = None
    for name in ("updated_at", "created_at", "uploaded_at"):
        if name in table.c:
            stamp_col = table.c[name]
            break
    selected = list(columns)
    if stamp_col is not None and stamp_col not in columns:
        selected.append(stamp_col)
    found: dict[str, tuple[dict, str]] = {}
    if not _table_ready(conn.engine, table.name):
        return found
    for row in conn.execute(select(*selected)).mappings():
        pk = {column.name: row[column.name] for column in columns}
        stamp = as_stamp(row[stamp_col.name], "") if stamp_col is not None and row.get(stamp_col.name) is not None else ""
        found[_pk_json(pk)] = (pk, stamp)
    return found


def _pending_map(conn: Connection) -> dict[tuple[str, str], dict]:
    latest: dict[tuple[str, str], dict] = {}
    if not _table_ready(conn.engine, "flow_changes"):
        return latest
    rows = conn.execute(
        text(
            "SELECT id, table_name, pk, op, changed_at, state FROM flow_changes "
            "WHERE state IN ('pending', 'held') ORDER BY id"
        )
    ).mappings()
    for row in rows:
        latest[(row["table_name"], row["pk"])] = dict(row)
    return latest


def _drop_change(conn: Connection, table_name: str, pk: str, change_id: int) -> None:
    conn.execute(
        text(
            "DELETE FROM flow_changes WHERE table_name = :table_name AND pk = :pk "
            "AND state IN ('pending', 'held') AND id <= :id"
        ),
        {"table_name": table_name, "pk": pk, "id": change_id},
    )


def _hold_change(conn: Connection, table_name: str, pk: str, change_id: int) -> None:
    conn.execute(
        text(
            "UPDATE flow_changes SET state = 'held' WHERE table_name = :table_name AND pk = :pk "
            "AND state = 'pending' AND id <= :id"
        ),
        {"table_name": table_name, "pk": pk, "id": change_id},
    )


def _ensure_pending(conn: Connection, table_name: str, pk: str, stamp: str, device: str) -> None:
    existing = conn.execute(
        text(
            "SELECT id FROM flow_changes WHERE table_name = :table_name AND pk = :pk "
            "AND state IN ('pending', 'held') LIMIT 1"
        ),
        {"table_name": table_name, "pk": pk},
    ).first()
    if existing:
        return
    conn.execute(
        text(
            "INSERT INTO flow_changes (table_name, pk, op, changed_at, device_id, state) "
            "VALUES (:table_name, :pk, 'insert', :changed_at, :device_id, 'pending')"
        ),
        {
            "table_name": table_name,
            "pk": pk,
            "changed_at": stamp or _now(),
            "device_id": device,
        },
    )


def _fetch_rows(conn: Connection, table, pks: list[dict]) -> list[dict]:
    if not pks:
        return []
    columns = list(table.primary_key.columns)
    if len(columns) == 1:
        name = columns[0].name
        values = [pk[name] for pk in pks]
        rows: list[dict] = []
        for offset in range(0, len(values), 200):
            chunk = values[offset : offset + 200]
            rows.extend(
                dict(row)
                for row in conn.execute(select(table).where(table.c[name].in_(chunk))).mappings()
            )
        return rows
    rows = []
    for pk in pks:
        stmt = select(table)
        for key, value in pk.items():
            stmt = stmt.where(table.c[key] == value)
        found = conn.execute(stmt).mappings().first()
        if found:
            rows.append(dict(found))
    return rows


def _apply_local(local: Engine, table, payload: dict) -> None:
    with local.begin() as conn:
        if conn.dialect.name == "sqlite":
            conn.execute(text("PRAGMA foreign_keys=OFF"))
        try:
            _upsert(conn, table, payload)
        finally:
            if conn.dialect.name == "sqlite":
                conn.execute(text("PRAGMA foreign_keys=ON"))


def _remove_local(local: Engine, table, pk: dict) -> None:
    with local.begin() as conn:
        if conn.dialect.name == "sqlite":
            conn.execute(text("PRAGMA foreign_keys=OFF"))
        try:
            _delete_where(conn, table, pk)
        finally:
            if conn.dialect.name == "sqlite":
                conn.execute(text("PRAGMA foreign_keys=ON"))


def _int_pk_value(pk: dict) -> int | None:
    if len(pk) != 1:
        return None
    value = next(iter(pk.values()))
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.isdigit():
        return int(value)
    return None


def _local_has_books(local: Engine) -> bool:
    """True when this PC already has a saved row. An empty file is a new device."""
    for table in _sync_tables():
        if not _table_ready(local, table.name):
            continue
        with local.connect() as conn:
            found = conn.execute(text(f'SELECT 1 FROM "{table.name}" LIMIT 1')).first()
        if found:
            return True
    return False


def _reconcile(local: Engine, cloud: Engine, *, catchup: bool, device: str) -> int:
    """Copy newer cloud rows down. Upload nothing here."""
    # A PC that already has books must not drop a local row the cloud has not seen.
    if catchup and _local_has_books(local):
        catchup = False
    pulled = 0
    started = _now()
    tables = _sync_tables()
    cloud_names = set(inspect(cloud).get_table_names())
    for table in tables:
        if table.name not in cloud_names:
            continue
        with cloud.connect() as conn:
            cloud_count = int(
                conn.execute(text(f'SELECT COUNT(*) FROM "{table.name}"')).scalar() or 0
            )
            cloud_stamps = _pk_stamps(conn, table) if cloud_count else {}
            # Deletes live in the clock table, which can be the only trace left.
            cloud_deletes = _delete_clocks(conn, table.name)
        # Read the change log with the rows. A log taken at the start of sync
        # misses a vendor saved while earlier tables are still copying.
        if _RECONCILE_PROBE is not None:
            _RECONCILE_PROBE(local, table.name)
        with local.connect() as conn:
            local_stamps = _pk_stamps(conn, table)
            pending = _pending_map(conn)
        to_pull: list[dict] = []
        drop_pending: list[tuple[str, int]] = []
        for key, (pk, cloud_stamp) in cloud_stamps.items():
            local_entry = local_stamps.get(key)
            local_stamp = local_entry[1] if local_entry else ""
            change = pending.get((table.name, key))
            if change and change["state"] == "held":
                continue
            # This PC already changed the row. Leave it here so the push can hold both copies.
            if change and local_entry is not None and change["op"] != "delete":
                continue
            if change and change["op"] == "insert":
                # A new local row that reused a cloud number stays here.
                # During the first catch-up, low numbers are the old snapshot or seed,
                # so the cloud row keeps that number.
                pk_value = _int_pk_value(pk)
                if catchup and (pk_value is None or pk_value < _HIGH):
                    to_pull.append(pk)
                    drop_pending.append((key, int(change["id"])))
                continue
            if change and change["changed_at"] >= cloud_stamp:
                continue
            if local_entry is None:
                to_pull.append(pk)
                continue
            if catchup:
                if not local_stamp or not cloud_stamp or cloud_stamp >= local_stamp:
                    to_pull.append(pk)
                    if change and change["changed_at"] < cloud_stamp:
                        drop_pending.append((key, int(change["id"])))
                continue
            if cloud_stamp and cloud_stamp > local_stamp:
                to_pull.append(pk)
        if to_pull:
            with cloud.connect() as conn:
                rows = _fetch_rows(conn, table, to_pull)
            for row in rows:
                payload = _payload(table, row)
                _apply_local(local, table, payload)
                pulled += 1
                pk = {column.name: payload.get(column.name, row.get(column.name)) for column in table.primary_key.columns}
                with local.begin() as conn:
                    _write_clock(conn, table.name, _pk_json(pk), _row_stamp(table, row, _now()), device, "upsert")
        if drop_pending:
            with local.begin() as conn:
                for key, change_id in drop_pending:
                    _drop_change(conn, table.name, key, change_id)
        # The cloud read above can take long enough for a new row to commit,
        # and its change log is written just after that commit.
        with local.connect() as conn:
            local_stamps = _pk_stamps(conn, table)
            pending = _pending_map(conn)
        remove: list[dict] = []
        keep: list[tuple[dict, str]] = []
        for key, (pk, local_stamp) in local_stamps.items():
            if key in cloud_stamps:
                continue
            change = pending.get((table.name, key))
            pk_value = _int_pk_value(pk)
            fresh = bool(local_stamp) and local_stamp >= started
            deleted_at = "" if catchup else cloud_deletes.get(key, "")
            cloud_removed = bool(deleted_at) and (not local_stamp or deleted_at >= local_stamp)
            stamp = local_stamp or (change["changed_at"] if change else _now())
            if catchup:
                # First copy only: drop leftover snapshot rows the cloud no longer has.
                if change or fresh or (pk_value is not None and pk_value >= _HIGH):
                    keep.append((pk, stamp))
                else:
                    remove.append(pk)
                continue
            # Everyday sync uploads what is only on this PC.
            # A recorded cloud delete is the only reason to remove it.
            if cloud_removed and not change:
                remove.append(pk)
            else:
                keep.append((pk, stamp))
        for pk in remove:
            _remove_local(local, table, pk)
        if keep:
            with local.begin() as conn:
                for pk, stamp in keep:
                    _ensure_pending(conn, table.name, _pk_json(pk), stamp, device)
    return pulled


def _push(local: Engine, cloud: Engine, device: str) -> tuple[int, int]:
    pushed = 0
    held = 0
    tables = _table_map()
    order = {name: index for index, name in enumerate(tables)}
    with local.connect() as conn:
        pending = _pending_map(conn)
    changes = sorted(
        pending.values(),
        key=lambda row: (0 if row["op"] == "delete" else 1, -order.get(row["table_name"], 0) if row["op"] == "delete" else order.get(row["table_name"], 0), row["id"]),
    )
    cloud_names = set(inspect(cloud).get_table_names())
    for change in changes:
        table = tables.get(change["table_name"])
        if table is None or table.name not in cloud_names:
            continue
        pk = _load_pk(change["pk"])
        if not pk:
            continue
        with cloud.connect() as conn:
            cloud_row = _fetch_rows(conn, table, [pk])
            clock = _read_clock(conn, table.name, change["pk"])
        cloud_row = cloud_row[0] if cloud_row else None
        if change["state"] == "held" and cloud_row is not None:
            held += 1
            continue
        with local.connect() as conn:
            local_row = _fetch_rows(conn, table, [pk])
        local_row = local_row[0] if local_row else None
        local_stamp = _row_stamp(table, local_row, change["changed_at"]) if local_row else change["changed_at"]
        cloud_stamp = ""
        cloud_device = ""
        if clock:
            cloud_stamp = as_stamp(clock["updated_at"], "")
            cloud_device = clock["device_id"] or ""
        elif cloud_row is not None:
            cloud_stamp = _row_stamp(table, cloud_row, "")
        if local_row is None and change["op"] != "delete":
            # The row disappeared without a recorded delete. Leave the cloud
            # copy in place so the pull below can bring it back.
            with local.begin() as conn:
                _drop_change(conn, table.name, change["pk"], int(change["id"]))
            continue
        if change["op"] == "delete":
            if cloud_row is None:
                with local.begin() as conn:
                    _drop_change(conn, table.name, change["pk"], int(change["id"]))
                continue
            if cloud_stamp and cloud_stamp > change["changed_at"]:
                with local.begin() as conn:
                    _drop_change(conn, table.name, change["pk"], int(change["id"]))
                continue
            with cloud.begin() as conn:
                _delete_where(conn, table, pk)
                _write_clock(conn, table.name, change["pk"], change["changed_at"], device, "delete")
            with local.begin() as conn:
                _drop_change(conn, table.name, change["pk"], int(change["id"]))
                _write_clock(conn, table.name, change["pk"], change["changed_at"], device, "delete")
            pushed += 1
            continue
        if change["op"] == "insert" and cloud_row is not None and cloud_device != device:
            with local.begin() as conn:
                _hold_change(conn, table.name, change["pk"], int(change["id"]))
            held += 1
            continue
        if cloud_stamp and cloud_stamp > local_stamp:
            if change["op"] == "delete":
                with local.begin() as conn:
                    _drop_change(conn, table.name, change["pk"], int(change["id"]))
                continue
            with local.begin() as conn:
                _hold_change(conn, table.name, change["pk"], int(change["id"]))
            held += 1
            continue
        if cloud_stamp and cloud_stamp == local_stamp and cloud_device not in ("", device):
            with local.begin() as conn:
                _hold_change(conn, table.name, change["pk"], int(change["id"]))
            held += 1
            continue
        payload = _payload(table, local_row)
        with cloud.begin() as conn:
            _upsert(conn, table, payload)
            _write_clock(conn, table.name, change["pk"], local_stamp, device, "upsert")
        with local.begin() as conn:
            _drop_change(conn, table.name, change["pk"], int(change["id"]))
            _write_clock(conn, table.name, change["pk"], local_stamp, device, "upsert")
        pushed += 1
    with local.connect() as conn:
        held = int(
            conn.execute(text("SELECT COUNT(*) FROM flow_changes WHERE state = 'held'")).scalar() or 0
        )
    return pushed, held


def _ensure_cloud_schema(cloud: Engine) -> None:
    global _CLOUD_SCHEMA
    if _CLOUD_SCHEMA and not _testing():
        return
    _sync_tables()
    Base.metadata.create_all(bind=cloud)
    _ensure_raw_cost_section(cloud)
    _ensure_party_invoice_prefix(cloud)
    _CLOUD_SCHEMA = True


def _ensure_raw_cost_section(cloud: Engine) -> None:
    """create_all does not add a column to a raw-cost table that already exists."""
    name = "practice_project_raw_cost_lines"
    if name not in set(inspect(cloud).get_table_names()):
        return
    present = {column["name"] for column in inspect(cloud).get_columns(name)}
    if "section" in present:
        return
    with cloud.begin() as conn:
        conn.execute(
            text(
                "ALTER TABLE practice_project_raw_cost_lines "
                "ADD COLUMN section VARCHAR(16) NOT NULL DEFAULT 'materials'"
            )
        )


def _ensure_party_invoice_prefix(cloud: Engine) -> None:
    """create_all does not add columns to a party table that already exists."""
    name = "practice_parties"
    if name not in set(inspect(cloud).get_table_names()):
        return
    present = {column["name"] for column in inspect(cloud).get_columns(name)}
    statements = []
    if "invoice_prefix_override" not in present:
        statements.append(
            "ALTER TABLE practice_parties ADD COLUMN invoice_prefix_override "
            "BOOLEAN NOT NULL DEFAULT FALSE"
        )
    if "invoice_prefix" not in present:
        statements.append("ALTER TABLE practice_parties ADD COLUMN invoice_prefix VARCHAR(20)")
    if not statements:
        return
    with cloud.begin() as conn:
        for statement in statements:
            conn.execute(text(statement))


def _set_status(local: Engine, *, error: str | None, synced: bool) -> None:
    with local.begin() as conn:
        if not _table_ready(conn.engine, "flow_sync_state"):
            return
        if synced:
            _state_set(conn, "last_sync_at", _now())
            _state_set(conn, "last_error", "")
        elif error is not None:
            _state_set(conn, "last_error", error)


def _result(local: Engine | None, *, pushed=0, pulled=0, held=0, error: str | None = None) -> dict:
    caught = False
    if local is not None:
        try:
            with local.connect() as conn:
                caught = _catchup_done(conn)
        except Exception:
            caught = False
    return {
        "pushed": pushed,
        "pulled": pulled,
        "held": held,
        "error": error,
        "catchup_done": caught,
        "syncing": False,
    }


def _ping(engine: Engine) -> bool:
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        return True
    except Exception:
        return False


def _reserve_key(kind: str, end: bool = False) -> str:
    return f"reserve:{kind}:end" if end else f"reserve:{kind}"


def _span_open(conn: Connection, kind: str) -> bool:
    try:
        nxt = int(_state_get(conn, _reserve_key(kind)) or 0)
        end = int(_state_get(conn, _reserve_key(kind, True)) or 0)
    except ValueError:
        return False
    return 0 < nxt < end


def _reserves_ready(local: Engine) -> bool:
    if not _table_ready(local, "flow_sync_state"):
        return False
    with local.connect() as conn:
        if not all(_span_open(conn, kind) for kind in _NUMBER_KINDS):
            return False
        if _table_ready(local, "flow_id_counter") and _table_ready(local, "practice_projects"):
            return not _needs_claim(conn, "practice_projects")
    return True


def _max_kind_seq(conn: Connection, kind: str) -> int:
    from app.modules.practice.templates import default_prefix, extract_seq

    highest = 0
    prefix = default_prefix(kind)
    if _table_ready(conn.engine, "practice_templates"):
        row = conn.execute(
            text(
                "SELECT number_prefix, number_next FROM practice_templates "
                "WHERE kind = :kind LIMIT 1"
            ),
            {"kind": kind},
        ).first()
        if row:
            if row[0]:
                prefix = str(row[0]).strip().upper() or prefix
            if row[1]:
                highest = max(highest, int(row[1]) - 1)
    if _table_ready(conn.engine, "practice_documents"):
        rows = conn.execute(
            text("SELECT number FROM practice_documents WHERE kind = :kind"),
            {"kind": kind},
        )
        for (number,) in rows:
            seq = extract_seq(number or "", prefix)
            if seq is not None:
                highest = max(highest, seq)
    return highest


def _take_block(conn: Connection, kind: str, floor: int, block: int) -> tuple[int, int]:
    insert = _insert_for(conn, FlowNumberReserve.__table__).values(kind=kind, next_value=1)
    insert = insert.on_conflict_do_nothing(index_elements=["kind"])
    conn.execute(insert)
    if conn.dialect.name == "postgresql":
        row = conn.execute(
            text(
                "SELECT next_value FROM flow_number_reserve "
                "WHERE kind = :kind FOR UPDATE"
            ),
            {"kind": kind},
        ).first()
    else:
        row = conn.execute(
            text("SELECT next_value FROM flow_number_reserve WHERE kind = :kind"),
            {"kind": kind},
        ).first()
    current = int(row[0]) if row and row[0] else 1
    start = max(current, floor + 1)
    end = start + block
    conn.execute(
        text("UPDATE flow_number_reserve SET next_value = :end WHERE kind = :kind"),
        {"end": end, "kind": kind},
    )
    return start, end


def _reserve_document_numbers(local: Engine, cloud: Engine) -> bool:
    """Reserve the next short block of quote, invoice, and RFQ numbers, plus project ids."""
    _NUMBER_LOCK.acquire()
    try:
        _ensure_cloud_schema(cloud)
        with local.connect() as conn:
            needed = [kind for kind in _NUMBER_KINDS if not _span_open(conn, kind)]
        if needed:
            granted: dict[str, tuple[int, int]] = {}
            for kind in needed:
                with local.connect() as conn:
                    floor = _max_kind_seq(conn, kind)
                with cloud.connect() as conn:
                    floor = max(floor, _max_kind_seq(conn, kind))
                with cloud.begin() as conn:
                    granted[kind] = _take_block(conn, kind, floor, _NUMBER_BLOCK)
            with local.begin() as conn:
                for kind, (start, end) in granted.items():
                    if _span_open(conn, kind):
                        continue
                    _state_set(conn, _reserve_key(kind), str(start))
                    _state_set(conn, _reserve_key(kind, True), str(end))
        try:
            _claim_blocks(local, cloud, only={"practice_projects"})
        except Exception:
            logger.warning("project id block was not reserved", exc_info=True)
        return True
    except Exception:
        logger.warning("number reserve did not finish", exc_info=True)
        return False
    finally:
        _NUMBER_LOCK.release()


def _pull_clocks(local: Engine, cloud: Engine, device: str) -> int:
    """Pull rows the other PC changed after the last sync. Skip rows this PC also changed."""
    if not _table_ready(cloud, "flow_row_clock"):
        return 0
    with local.connect() as conn:
        since = _state_get(conn, "last_sync_at")
    if not since:
        return 0
    with cloud.connect() as conn:
        clocks = list(
            conn.execute(
                text(
                    "SELECT table_name, pk, updated_at, op FROM flow_row_clock "
                    "WHERE updated_at > :since"
                ),
                {"since": since},
            ).mappings()
        )
    if not clocks:
        return 0
    tables = _table_map()
    with local.connect() as conn:
        pending = _pending_map(conn)
    pulled = 0
    for clock in clocks:
        table = tables.get(clock["table_name"])
        if table is None:
            continue
        try:
            pk = _load_pk(clock["pk"])
        except Exception:
            continue
        if not pk:
            continue
        change = pending.get((table.name, clock["pk"]))
        if change and change["op"] != "delete":
            continue
        if clock["op"] == "delete":
            if change:
                continue
            with local.connect() as conn:
                rows = _fetch_rows(conn, table, [pk])
            if not rows:
                continue
            local_stamp = _row_stamp(table, rows[0], "")
            deleted_at = as_stamp(clock["updated_at"], "")
            if local_stamp and deleted_at < local_stamp:
                continue
            _remove_local(local, table, pk)
            pulled += 1
            continue
        with cloud.connect() as conn:
            rows = _fetch_rows(conn, table, [pk])
        if not rows:
            continue
        payload = _payload(table, rows[0])
        _apply_local(local, table, payload)
        with local.begin() as conn:
            _write_clock(
                conn,
                table.name,
                clock["pk"],
                as_stamp(clock["updated_at"], _now()),
                device,
                "upsert",
            )
        pulled += 1
    return pulled


def _pending_count(local: Engine) -> int:
    if not _table_ready(local, "flow_changes"):
        return 0
    with local.connect() as conn:
        return int(
            conn.execute(text("SELECT COUNT(*) FROM flow_changes WHERE state = 'pending'")).scalar() or 0
        )


def _repair_done(local: Engine) -> bool:
    if not _table_ready(local, "flow_sync_state"):
        return False
    with local.connect() as conn:
        return _state_get(conn, "repair_done") == "1"


def _open_cloud(local: Engine):
    """Return (engine, owns, error). owns means the caller must dispose it."""
    if _testing():
        return None, False, None
    from app.cloud_link_store import live_database_url, load

    data = load()
    if data.get("mode") != "cloud" or data.get("status") != "live":
        return None, False, None
    url = live_database_url()
    if not url:
        return None, False, None
    cloud_engine = make_engine(url)
    cloud_engine.flow_sync_role = "cloud"
    if not _ping(cloud_engine):
        cloud_engine.dispose()
        _set_status(local, error=OFFLINE_MESSAGE, synced=False)
        return None, False, OFFLINE_MESSAGE
    return cloud_engine, True, None


def run_sync(
    *,
    local_engine: Engine | None = None,
    cloud_engine: Engine | None = None,
    device_id: str | None = None,
    wait: bool = True,
    scope: str = "full",
) -> dict:
    """Push dirty rows. A full scope also repairs every table. Log out uses push."""
    global _SYNCING
    if not wait:
        if not _LOCK.acquire(blocking=False):
            return {"pushed": 0, "pulled": 0, "held": 0, "error": None, "catchup_done": False, "syncing": True}
    else:
        _LOCK.acquire()
    _SYNCING = True
    owns_cloud = cloud_engine is None
    local = local_engine
    try:
        if local is None:
            from app.database import engine as request_engine

            local = request_engine
        device = _device_id(device_id)
        if cloud_engine is None:
            cloud_engine, owns_cloud, open_error = _open_cloud(local)
            if cloud_engine is None:
                return _result(local, error=open_error)
        try:
            _ensure_cloud_schema(cloud_engine)
            if scope == "push" or (scope == "follow" and _repair_done(local)):
                pulled = _pull_clocks(local, cloud_engine, device) if scope == "follow" else 0
                _reserve_document_numbers(local, cloud_engine)
                _promote_reserved(local)
                pushed, held = _push(local, cloud_engine, device)
                _set_status(local, error=None, synced=True)
                return _result(local, pushed=pushed, pulled=pulled, held=held)
            with local.connect() as conn:
                caught_up = _catchup_done(conn)
            if not caught_up:
                _reconcile(local, cloud_engine, catchup=True, device=device)
                with local.begin() as conn:
                    _state_set(conn, "catchup_done", "1")
            _claim_blocks(local, cloud_engine)
            pushed, held = _push(local, cloud_engine, device)
            pulled = _reconcile(local, cloud_engine, catchup=False, device=device)
            # Offline invoices carry an s- tag. Replace it only after the pull,
            # so the next real number includes what the other PC already saved.
            if _promote_provisional_numbers(local):
                pushed_more, held = _push(local, cloud_engine, device)
                pushed += pushed_more
            _reserve_document_numbers(local, cloud_engine)
            with local.begin() as conn:
                _state_set(conn, "repair_done", "1")
            _set_status(local, error=None, synced=True)
            return _result(local, pushed=pushed, pulled=pulled, held=held)
        except OperationalError:
            logger.warning("cloud sync did not finish (offline)")
            _set_status(local, error=OFFLINE_MESSAGE, synced=False)
            return _result(local, error=OFFLINE_MESSAGE)
        except Exception:
            logger.warning("cloud sync did not finish", exc_info=True)
            _set_status(local, error=GENERIC_MESSAGE, synced=False)
            return _result(local, error=GENERIC_MESSAGE)
    finally:
        if owns_cloud and cloud_engine is not None:
            cloud_engine.dispose()
        _SYNCING = False
        _LOCK.release()


def _promote_provisional_numbers(local: Engine, issuer=None) -> int:
    """Give s- quote, invoice, and RFQ numbers their real sequence, then let the next push upload them."""
    if not _table_ready(local, "practice_documents"):
        return 0
    from sqlalchemy.orm import sessionmaker

    from app.modules.practice.templates import promote_provisional_documents

    db = sessionmaker(bind=local)()
    try:
        count = promote_provisional_documents(db, issuer=issuer)
        if count:
            db.commit()
        else:
            db.rollback()
        return count
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def _promote_reserved(local: Engine) -> int:
    """Replace s- tags from this PC's reserved block. Leave the tag if the block is empty."""
    from app.modules.practice.templates import consume_reserved_number

    return _promote_provisional_numbers(local, issuer=consume_reserved_number)


def sync_now() -> dict:
    return run_sync(wait=True)


def sync_push() -> dict:
    """Log out. Push the change list only. An empty list does not open the cloud."""
    from app.database import engine as request_engine

    local = request_engine
    if _pending_count(local) == 0:
        return _result(local)
    return run_sync(scope="push", wait=True)


def reserve_now(*, local_engine: Engine | None = None, cloud_engine: Engine | None = None) -> dict:
    """Reserve the next document numbers without copying the books."""
    local = local_engine
    if local is None:
        from app.database import engine as request_engine

        local = request_engine
    if cloud_engine is None and _reserves_ready(local):
        return {"reserved": True, "error": None}
    owns = cloud_engine is None
    cloud = cloud_engine
    try:
        if cloud is None:
            cloud, owns, error = _open_cloud(local)
            if cloud is None:
                return {"reserved": False, "error": error}
        ok = _reserve_document_numbers(local, cloud)
        return {"reserved": bool(ok and _reserves_ready(local)), "error": None if ok else GENERIC_MESSAGE}
    finally:
        if owns and cloud is not None:
            cloud.dispose()


def resolve_held(choice: str, *, local_engine: Engine | None = None, cloud_engine: Engine | None = None) -> dict:
    """Keep this PC's copy, or replace it with the cloud copy. The other copy is not deleted until then."""
    local = local_engine
    if local is None:
        from app.database import engine as request_engine

        local = request_engine
    if choice == "mine":
        _keep_held_mine(local)
        return _result(local)
    if choice == "cloud":
        return _keep_held_cloud(local, cloud_engine)
    return _result(local, error=GENERIC_MESSAGE)


def _held_rows(local: Engine) -> list[dict]:
    if not _table_ready(local, "flow_changes"):
        return []
    with local.connect() as conn:
        return [
            dict(row)
            for row in conn.execute(
                text("SELECT id, table_name, pk FROM flow_changes WHERE state = 'held' ORDER BY id")
            ).mappings()
        ]


def _keep_held_mine(local: Engine) -> None:
    tables = _table_map()
    stamp = _now()
    now = datetime.utcnow()
    for row in _held_rows(local):
        table = tables.get(row["table_name"])
        try:
            pk = _load_pk(row["pk"])
        except Exception:
            pk = {}
        if table is not None and pk and "updated_at" in table.c:
            stmt = table.update()
            for key, value in pk.items():
                stmt = stmt.where(table.c[key] == value)
            with local.begin() as conn:
                conn.execute(stmt.values(updated_at=now))
        with local.begin() as conn:
            conn.execute(
                text(
                    "UPDATE flow_changes SET state = 'pending', changed_at = :stamp, op = 'update' "
                    "WHERE id = :id"
                ),
                {"stamp": stamp, "id": row["id"]},
            )


def _keep_held_cloud(local: Engine, cloud_engine: Engine | None) -> dict:
    owns = cloud_engine is None
    cloud = cloud_engine
    _LOCK.acquire()
    try:
        if cloud is None:
            cloud, owns, error = _open_cloud(local)
            if cloud is None:
                return _result(local, error=error or GENERIC_MESSAGE)
        tables = _table_map()
        for row in _held_rows(local):
            table = tables.get(row["table_name"])
            try:
                pk = _load_pk(row["pk"])
            except Exception:
                pk = {}
            found = []
            if table is not None and pk:
                with cloud.connect() as conn:
                    found = _fetch_rows(conn, table, [pk])
            if found:
                _apply_local(local, table, _payload(table, found[0]))
            elif table is not None and pk:
                _remove_local(local, table, pk)
            with local.begin() as conn:
                _drop_change(conn, row["table_name"], row["pk"], int(row["id"]))
        return _result(local)
    finally:
        if owns and cloud is not None:
            cloud.dispose()
        _LOCK.release()


def sync_public_status() -> dict:
    """Counts for the UI. Missing tables report zeros."""
    payload = {
        "pending_changes": 0,
        "held_changes": 0,
        "last_sync_at": None,
        "sync_error": None,
        "syncing": _SYNCING,
        "catchup_done": False,
    }
    try:
        from app.database import engine

        if not _table_ready(engine, "flow_changes"):
            return payload
        with engine.connect() as conn:
            payload["pending_changes"] = int(
                conn.execute(text("SELECT COUNT(*) FROM flow_changes WHERE state = 'pending'")).scalar() or 0
            )
            payload["held_changes"] = int(
                conn.execute(text("SELECT COUNT(*) FROM flow_changes WHERE state = 'held'")).scalar() or 0
            )
            if _table_ready(engine, "flow_sync_state"):
                synced = _state_get(conn, "last_sync_at")
                error = _state_get(conn, "last_error")
                payload["last_sync_at"] = synced or None
                payload["sync_error"] = error or None
                payload["catchup_done"] = _state_get(conn, "catchup_done") == "1"
    except Exception:
        return payload
    return payload


def _loop() -> None:
    while not _STOP:
        started = time.monotonic()
        try:
            from app.cloud_link_store import load

            data = load()
            if data.get("mode") == "cloud" and data.get("status") == "live":
                run_sync(wait=False, scope="follow")
        except Exception:
            logger.warning("cloud sync loop failed", exc_info=True)
        remain = SYNC_INTERVAL_SECONDS - (time.monotonic() - started)
        deadline = time.monotonic() + max(1, remain)
        while time.monotonic() < deadline and not _STOP:
            time.sleep(1)


def start_background_sync() -> None:
    global _STARTED
    if _STARTED or _testing():
        return
    _STARTED = True
    threading.Thread(target=_loop, name="cloud-sync", daemon=True).start()


def _record_changes(session: Session, _flush_context) -> None:
    if session.info.get("sync_apply"):
        return
    if not _ACCEPT and not _testing():
        return
    try:
        bind = session.get_bind()
    except Exception:
        return
    if bind is None or bind.dialect.name != "sqlite":
        return
    if getattr(bind, "flow_sync_role", None) == "cloud":
        return
    if id(bind) not in _LOG_ENGINES:
        return
    stamp = _now()
    device = _device_id()
    rows = []
    seen: set[int] = set()
    for obj, op in (
        *((item, "delete") for item in session.deleted),
        *((item, "insert") for item in session.new),
        *((item, "update") for item in session.dirty),
    ):
        if id(obj) in seen:
            continue
        if op == "update" and (obj in session.new or obj in session.deleted):
            continue
        if op == "update" and not session.is_modified(obj, include_collections=False):
            continue
        pk = _identity_pk(obj)
        table = getattr(obj, "__table__", None)
        if pk is None or table is None:
            continue
        seen.add(id(obj))
        rows.append(
            {
                "table_name": table.name,
                "pk": _pk_json(pk),
                "op": op,
                "changed_at": _object_stamp(obj, stamp),
                "device_id": device,
                "state": "pending",
            }
        )
    if not rows:
        return
    # Keep this off the user transaction. A nested write here can roll the save back.
    session.info.setdefault("_flow_log", []).extend(rows)
    session.info["_flow_bind"] = bind


def _write_recorded(session: Session) -> None:
    rows = session.info.pop("_flow_log", None)
    bind = session.info.pop("_flow_bind", None)
    if not rows or bind is None:
        return
    try:
        with bind.begin() as conn:
            conn.execute(FlowChange.__table__.insert(), rows)
    except Exception:
        logger.warning("could not record local changes for sync")


def _drop_recorded(session: Session) -> None:
    session.info.pop("_flow_log", None)
    session.info.pop("_flow_bind", None)


def _free_assigned_id(conn: Connection, table, column, assigned: int) -> int | None:
    """Return a primary key this insert can use.

    A row already on the table can sit inside this PC's id block, usually
    because it arrived from the other computer. Handing that id out again
    makes the insert fail, and the failed save rolls the counter back, so
    the next try hits the same id. Step past every taken id still inside
    the block. When the block has none left, leave the id unset and let
    SQLite choose the next one.
    """
    taken = conn.execute(select(column).where(column == assigned).limit(1)).first()
    if taken is None:
        return assigned
    row = conn.execute(
        text("SELECT claim_end FROM flow_id_counter WHERE table_name = :name"),
        {"name": table.name},
    ).first()
    if not row:
        return None
    claim_end = int(row[0])
    top = conn.execute(
        select(column)
        .where(column >= assigned, column < claim_end)
        .order_by(column.desc())
        .limit(1)
    ).scalar()
    free = int(top) + 1 if top is not None else assigned
    if free >= claim_end:
        conn.execute(
            text(
                "UPDATE flow_id_counter SET next_id = :end "
                "WHERE table_name = :name AND next_id < :end"
            ),
            {"end": claim_end, "name": table.name},
        )
        return None
    conn.execute(
        text("UPDATE flow_id_counter SET next_id = :nxt WHERE table_name = :name"),
        {"nxt": free + 1, "name": table.name},
    )
    return free


def _assign_new_ids(session: Session, _flush_context, _instances) -> None:
    if session.info.get("sync_apply"):
        return
    if not _ACCEPT and not _testing():
        return
    try:
        bind = session.get_bind()
    except Exception:
        return
    if bind is None or bind.dialect.name != "sqlite":
        return
    if getattr(bind, "flow_sync_role", None) == "cloud":
        return
    if id(bind) not in _LOG_ENGINES:
        return
    try:
        conn = session.connection()
    except Exception:
        return
    device = _device_id()
    for obj in list(session.new):
        table = getattr(obj, "__table__", None)
        if table is None or table.name in SKIP_TABLES:
            continue
        column = _single_int_pk(table)
        if column is None:
            continue
        current = getattr(obj, column.key, None)
        if current is not None:
            continue
        try:
            assigned = _assign_id(conn, table.name, device)
            if assigned is not None:
                assigned = _free_assigned_id(conn, table, column, assigned)
        except Exception:
            assigned = None
        if assigned is None:
            continue
        setattr(obj, column.key, assigned)
        if assigned < _HIGH:
            _raise_sequence(conn, table.name, assigned)


event.listen(Session, "before_flush", _assign_new_ids)
event.listen(Session, "after_flush", _record_changes)
event.listen(Session, "after_commit", _write_recorded)
event.listen(Session, "after_rollback", _drop_recorded)
