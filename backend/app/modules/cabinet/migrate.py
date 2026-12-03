"""Lightweight alters for Cabinet Flow tables already created by create_all."""

from __future__ import annotations

from sqlalchemy import text


def _columns(conn, table: str) -> set[str]:
    rows = conn.execute(text(f"PRAGMA table_info({table})")).fetchall()
    return {row[1] for row in rows}


def _table_exists(conn, table: str) -> bool:
    row = conn.execute(
        text("SELECT name FROM sqlite_master WHERE type='table' AND name=:name"),
        {"name": table},
    ).fetchone()
    return row is not None


def _trim_sides(conn, table: str) -> None:
    if not _table_exists(conn, table):
        return
    cols = _columns(conn, table)
    for name in ("trim_length_1_mm", "trim_length_2_mm", "trim_width_1_mm", "trim_width_2_mm"):
        if name not in cols:
            conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {name} NUMERIC(8, 2)"))
    if "trim_mm" not in cols and "trim_mm" not in _columns(conn, table):
        return
    conn.execute(
        text(
            f"""
            UPDATE {table}
            SET trim_length_1_mm = COALESCE(trim_length_1_mm, trim_mm, 10),
                trim_length_2_mm = COALESCE(trim_length_2_mm, trim_mm, 10),
                trim_width_1_mm = COALESCE(trim_width_1_mm, trim_mm, 10),
                trim_width_2_mm = COALESCE(trim_width_2_mm, trim_mm, 10)
            """
        )
    )


def migrate(engine) -> None:
    with engine.begin() as conn:
        _trim_sides(conn, "cabinet_optimizer_settings")
        if _table_exists(conn, "cabinet_jobs"):
            job_cols = _columns(conn, "cabinet_jobs")
            if "nest_plan" not in job_cols:
                conn.execute(text("ALTER TABLE cabinet_jobs ADD COLUMN nest_plan JSON"))
        if not _table_exists(conn, "cabinet_job_lines"):
            return
        cols = _columns(conn, "cabinet_job_lines")
        if "source_product_id" not in cols:
            conn.execute(text("ALTER TABLE cabinet_job_lines ADD COLUMN source_product_id INTEGER"))
        if "detail" not in cols:
            conn.execute(text("ALTER TABLE cabinet_job_lines ADD COLUMN detail VARCHAR(200)"))
        if "bundle_path" not in cols:
            conn.execute(text("ALTER TABLE cabinet_job_lines ADD COLUMN bundle_path JSON"))
        if "notes" not in cols:
            conn.execute(text("ALTER TABLE cabinet_job_lines ADD COLUMN notes VARCHAR(1000)"))
