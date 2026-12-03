"""Work Flow expense ledgers must reference practice_ledgers, not Ledger Flow ledgers."""

from sqlalchemy import create_engine, text

from app.modules.practice.migrate import _retarget_practice_ledger_fks


def _target(engine, table: str, column: str) -> str | None:
    with engine.connect() as conn:
        for row in conn.execute(text(f"PRAGMA foreign_key_list({table})")).fetchall():
            if row[3] == column:
                return row[2]
    return None


def test_expense_ledger_fk_moves_onto_practice_ledgers(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'fk.db'}")
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE practice_ledgers (id INTEGER PRIMARY KEY, user_profile_id INTEGER, source_ledger_id INTEGER)"))
        conn.execute(text("INSERT INTO practice_ledgers (id, user_profile_id) VALUES (129, 2)"))
        conn.execute(
            text(
                """
                CREATE TABLE practice_expenses (
                    id INTEGER PRIMARY KEY,
                    user_profile_id INTEGER NOT NULL,
                    project_id INTEGER NOT NULL,
                    ledger_id INTEGER NOT NULL,
                    description VARCHAR(240) NOT NULL,
                    amount NUMERIC(18, 2) NOT NULL,
                    is_archived BOOLEAN NOT NULL,
                    created_at DATETIME NOT NULL,
                    FOREIGN KEY(ledger_id) REFERENCES ledgers (id)
                )
                """
            )
        )
        conn.execute(text("CREATE INDEX ix_practice_expenses_ledger_id ON practice_expenses (ledger_id)"))
        conn.execute(text("PRAGMA foreign_keys=OFF"))
        conn.execute(
            text(
                "INSERT INTO practice_expenses "
                "(id, user_profile_id, project_id, ledger_id, description, amount, is_archived, created_at) "
                "VALUES (1, 2, 38, 129, 'Drawings', 1800, 0, '2026-11-13')"
            )
        )

    assert _target(engine, "practice_expenses", "ledger_id") == "ledgers"
    _retarget_practice_ledger_fks(engine)
    assert _target(engine, "practice_expenses", "ledger_id") == "practice_ledgers"

    with engine.begin() as conn:
        conn.execute(text("PRAGMA foreign_keys=ON"))
        row = conn.execute(text("SELECT description, amount FROM practice_expenses WHERE id = 1")).fetchone()
        assert row == ("Drawings", 1800)
        conn.execute(
            text(
                "INSERT INTO practice_expenses "
                "(user_profile_id, project_id, ledger_id, description, amount, is_archived, created_at) "
                "VALUES (2, 38, 129, 'Again', 10, 0, '2026-11-13')"
            )
        )
