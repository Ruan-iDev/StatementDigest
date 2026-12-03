"""Copy Flow tables from the local database into Postgres."""

from __future__ import annotations

import json
import re
from collections.abc import Sequence
from datetime import datetime
from decimal import Decimal

from sqlalchemy import Boolean, DateTime, Integer, JSON, Numeric, String, Text, func, inspect, select, text
from sqlalchemy.engine import Engine
from sqlalchemy.schema import Table

_IDENT = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
_CHUNK = 200


def ident(name: str) -> bool:
    return bool(_IDENT.match(name))


def table_counts(engine: Engine, tables: Sequence[Table]) -> dict[str, int]:
    known = set(inspect(engine).get_table_names())
    counts: dict[str, int] = {}
    with engine.connect() as conn:
        for table in tables:
            if table.name not in known:
                counts[table.name] = 0
                continue
            counts[table.name] = int(conn.execute(select(func.count()).select_from(table)).scalar() or 0)
    return counts


def _fallback(column):
    if isinstance(column.type, Boolean):
        return False
    if isinstance(column.type, Integer):
        return 0
    if isinstance(column.type, (String, Text)):
        return ""
    if isinstance(column.type, DateTime):
        return datetime.utcnow()
    if isinstance(column.type, Numeric):
        return Decimal("0")
    if isinstance(column.type, JSON):
        return {}
    return None


def _python_default(column):
    default = column.default
    arg = getattr(default, "arg", None) if default is not None else None
    if getattr(default, "is_callable", False) or callable(arg):
        try:
            return arg()
        except TypeError:
            try:
                return arg(None)
            except Exception:
                return _fallback(column)
    if arg is not None:
        return arg
    return _fallback(column)


def _datetime(value):
    if isinstance(value, datetime):
        parsed = value
    elif isinstance(value, str):
        text_value = value.strip()
        if text_value.endswith("Z"):
            text_value = text_value[:-1]
        if " " in text_value and "T" not in text_value:
            text_value = text_value.replace(" ", "T", 1)
        try:
            parsed = datetime.fromisoformat(text_value)
        except ValueError:
            return value
    else:
        return value
    if parsed.tzinfo is not None:
        parsed = parsed.replace(tzinfo=None)
    return parsed


def _value(column, value):
    if value is None:
        return None
    if isinstance(column.type, Boolean) and isinstance(value, (int, str)):
        if isinstance(value, str):
            return value.strip().lower() in {"1", "true", "t", "yes"}
        return bool(value)
    if isinstance(column.type, DateTime):
        return _datetime(value)
    if isinstance(column.type, JSON) and isinstance(value, str):
        text_value = value.strip()
        if not text_value:
            return {} if not column.nullable else None
        try:
            return json.loads(text_value)
        except json.JSONDecodeError:
            return {} if not column.nullable else None
    return value


def _row(columns, present: set[str], source: dict) -> dict:
    row = {}
    for column in columns:
        if column.name in present:
            row[column.name] = _value(column, source[column.name])
        elif not column.nullable:
            row[column.name] = _python_default(column)
    return row


def _reset_destination(dst: Engine, tables: Sequence[Table]) -> None:
    if dst.dialect.name != "postgresql":
        return
    known = set(inspect(dst).get_table_names())
    names = [table.name for table in tables if table.name in known and ident(table.name)]
    if not names:
        return
    quoted = ", ".join(f'"{name}"' for name in names)
    with dst.begin() as conn:
        conn.execute(text(f"TRUNCATE {quoted} RESTART IDENTITY CASCADE"))


def _widen_strings(src: Engine, dst: Engine, tables: Sequence[Table]) -> None:
    """SQLite keeps text that is longer than a declared varchar. Postgres does not."""
    if dst.dialect.name != "postgresql":
        return
    source_known = set(inspect(src).get_table_names())
    for table in tables:
        if table.name not in source_known or not ident(table.name):
            continue
        present = {column["name"] for column in inspect(src).get_columns(table.name)}
        for column in table.columns:
            if column.name not in present or not ident(column.name):
                continue
            if not isinstance(column.type, String) or not column.type.length:
                continue
            with src.connect() as conn:
                longest = conn.execute(select(func.max(func.length(column)))).scalar()
            if not isinstance(longest, int) or longest <= column.type.length:
                continue
            with dst.begin() as conn:
                conn.execute(text(f'ALTER TABLE "{table.name}" ALTER COLUMN "{column.name}" TYPE text'))


def _reset_sequences(dst: Engine, tables: Sequence[Table]) -> None:
    if dst.dialect.name != "postgresql":
        return
    with dst.begin() as conn:
        for table in tables:
            if not ident(table.name):
                continue
            for column in table.primary_key.columns:
                if not ident(column.name):
                    continue
                seq = conn.execute(
                    text("SELECT pg_get_serial_sequence(:table_name, :column_name)"),
                    {"table_name": table.name, "column_name": column.name},
                ).scalar()
                if not isinstance(seq, str) or not seq:
                    continue
                conn.execute(
                    text(
                        f'SELECT setval(:seq, COALESCE((SELECT MAX("{column.name}") '
                        f'FROM "{table.name}"), 1), '
                        f'(SELECT MAX("{column.name}") FROM "{table.name}") IS NOT NULL)'
                    ),
                    {"seq": seq},
                )


def copy_tables(src: Engine, dst: Engine, tables: Sequence[Table]) -> dict[str, int]:
    """Replace destination rows with the source rows. Returns source counts."""
    _widen_strings(src, dst, tables)
    _reset_destination(dst, tables)
    source_known = set(inspect(src).get_table_names())
    replica = False
    if dst.dialect.name == "postgresql":
        with dst.connect() as conn:
            try:
                conn.execute(text("SET session_replication_role = 'replica'"))
                conn.commit()
                replica = True
            except Exception:
                conn.rollback()
    try:
        for table in tables:
            if table.name not in source_known:
                continue
            columns = [column for column in table.columns if ident(column.name)]
            present = {column["name"] for column in inspect(src).get_columns(table.name)}
            columns = [column for column in columns if column.name in present or not column.nullable]
            if not columns:
                continue
            offset = 0
            while True:
                read_columns = [column for column in columns if column.name in present]
                with src.connect() as src_conn:
                    batch = (
                        src_conn.execute(select(*read_columns).limit(_CHUNK).offset(offset))
                        .mappings()
                        .all()
                    )
                if not batch:
                    break
                rows = [_row(columns, present, row) for row in batch]
                with dst.begin() as dst_conn:
                    dst_conn.execute(table.insert(), rows)
                offset += len(batch)
                if len(batch) < _CHUNK:
                    break
    finally:
        if replica:
            with dst.begin() as conn:
                conn.execute(text("SET session_replication_role = 'origin'"))
    _reset_sequences(dst, tables)
    return table_counts(src, tables)
