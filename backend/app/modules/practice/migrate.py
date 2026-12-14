"""Lightweight alters for Practice tables already created by create_all."""

from __future__ import annotations

from decimal import Decimal

from sqlalchemy import text


def _columns(conn, table: str) -> set[str]:
    rows = conn.execute(text(f"PRAGMA table_info({table})")).fetchall()
    return {r[1] for r in rows}


def _table_exists(conn, table: str) -> bool:
    row = conn.execute(
        text("SELECT name FROM sqlite_master WHERE type='table' AND name=:n"),
        {"n": table},
    ).fetchone()
    return row is not None


def _ordered_columns(conn, table: str) -> list[str]:
    rows = conn.execute(text(f"PRAGMA table_info({table})")).fetchall()
    return [row[1] for row in rows]


def _foreign_key_target(conn, table: str, column: str) -> str | None:
    for row in conn.execute(text(f"PRAGMA foreign_key_list({table})")).fetchall():
        if row[3] == column:
            return row[2]
    return None


def _remap_ledger_ids(conn, table: str, column: str) -> None:
    """Point leftover Ledger Flow ids at the copied Work Flow ledger, when one exists."""
    if "source_ledger_id" not in _columns(conn, "practice_ledgers"):
        return
    if "user_profile_id" not in _columns(conn, table):
        return
    conn.execute(
        text(
            f"""
            UPDATE {table}
            SET {column} = (
                SELECT pl.id FROM practice_ledgers pl
                WHERE pl.source_ledger_id = {table}.{column}
                  AND pl.user_profile_id = {table}.user_profile_id
            )
            WHERE {column} IS NOT NULL
              AND NOT EXISTS (
                  SELECT 1 FROM practice_ledgers pl WHERE pl.id = {table}.{column}
              )
              AND EXISTS (
                  SELECT 1 FROM practice_ledgers pl
                  WHERE pl.source_ledger_id = {table}.{column}
                    AND pl.user_profile_id = {table}.user_profile_id
              )
            """
        )
    )


def _retarget_ledger_foreign_key(conn, table: str, column: str) -> None:
    """SQLite cannot alter a foreign key. Rebuild when it still points at ledgers."""
    if table not in {"practice_expenses", "practice_documents"}:
        return
    if column not in {"ledger_id", "income_ledger_id"}:
        return
    if not _table_exists(conn, table) or not _table_exists(conn, "practice_ledgers"):
        return
    if _foreign_key_target(conn, table, column) != "ledgers":
        return
    _remap_ledger_ids(conn, table, column)
    orphans = conn.execute(
        text(
            f"""
            SELECT COUNT(*) FROM {table}
            WHERE {column} IS NOT NULL
              AND NOT EXISTS (
                  SELECT 1 FROM practice_ledgers pl WHERE pl.id = {table}.{column}
              )
            """
        )
    ).scalar()
    if orphans:
        return
    create_row = conn.execute(
        text("SELECT sql FROM sqlite_master WHERE type='table' AND name=:n"),
        {"n": table},
    ).fetchone()
    if not create_row or not create_row[0] or "REFERENCES ledgers" not in create_row[0]:
        return
    indexes = [
        row[0]
        for row in conn.execute(
            text(
                "SELECT sql FROM sqlite_master "
                "WHERE type='index' AND tbl_name=:n AND sql IS NOT NULL"
            ),
            {"n": table},
        ).fetchall()
        if row[0]
    ]
    new_name = f"{table}__ledger_fk"
    if _table_exists(conn, new_name):
        conn.execute(text(f"DROP TABLE {new_name}"))
    create_sql = create_row[0].replace(f"CREATE TABLE {table}", f"CREATE TABLE {new_name}", 1)
    create_sql = create_sql.replace("REFERENCES ledgers", "REFERENCES practice_ledgers")
    conn.execute(text(create_sql))
    columns = _ordered_columns(conn, table)
    column_list = ", ".join(columns)
    conn.execute(
        text(f"INSERT INTO {new_name} ({column_list}) SELECT {column_list} FROM {table}")
    )
    conn.execute(text(f"DROP TABLE {table}"))
    conn.execute(text(f"ALTER TABLE {new_name} RENAME TO {table}"))
    for index_sql in indexes:
        conn.execute(text(index_sql))


def _retarget_practice_ledger_fks(engine) -> None:
    with engine.connect() as conn:
        conn.execute(text("PRAGMA foreign_keys=OFF"))
        conn.commit()
        trans = conn.begin()
        try:
            _retarget_ledger_foreign_key(conn, "practice_expenses", "ledger_id")
            _retarget_ledger_foreign_key(conn, "practice_documents", "income_ledger_id")
            trans.commit()
        except Exception:
            trans.rollback()
            raise
        conn.execute(text("PRAGMA foreign_keys=ON"))
        conn.commit()


_SPLIT_COMPANY = " · Company"
_SPLIT_STAFF = " · Staff"


def _fold_split_trail_lines(conn) -> None:
    """Turn an older company line plus staff line into one trail line that lists both."""
    if not _table_exists(conn, "practice_entries"):
        return
    if "paired_expense_id" not in _columns(conn, "practice_entries"):
        return
    rows = conn.execute(
        text(
            "SELECT id, user_profile_id, project_id, title, occurred_on, expense_id, amount "
            "FROM practice_entries "
            "WHERE entry_type = 'expense' AND paired_expense_id IS NULL "
            "AND title LIKE :suffix "
            "ORDER BY id"
        ),
        {"suffix": f"%{_SPLIT_COMPANY}"},
    ).fetchall()
    for entry_id, profile_id, project_id, title, occurred_on, expense_id, amount in rows:
        if not title or not str(title).endswith(_SPLIT_COMPANY) or not expense_id:
            continue
        base = str(title)[: -len(_SPLIT_COMPANY)].strip()
        if not base:
            continue
        staff_rows = conn.execute(
            text(
                "SELECT id, expense_id, amount, occurred_on FROM practice_entries "
                "WHERE entry_type = 'expense' AND user_profile_id = :uid "
                "AND project_id = :pid AND title = :title AND id != :id "
                "ORDER BY id"
            ),
            {
                "uid": profile_id,
                "pid": project_id,
                "title": f"{base}{_SPLIT_STAFF}",
                "id": entry_id,
            },
        ).fetchall()
        match = next((staff for staff in staff_rows if staff[3] == occurred_on and staff[1]), None)
        if match is None:
            continue
        staff_entry_id, staff_expense_id, staff_amount, _when = match
        vendor = None
        if _table_exists(conn, "practice_expenses"):
            vendor_row = conn.execute(
                text("SELECT vendor_name FROM practice_expenses WHERE id = :id"),
                {"id": expense_id},
            ).fetchone()
            vendor = vendor_row[0] if vendor_row else None
        body = str(vendor).strip() if vendor else None
        conn.execute(
            text(
                "UPDATE practice_entries "
                "SET title = :title, amount = :amount, paired_expense_id = :paired, body = :body "
                "WHERE id = :id"
            ),
            {
                "title": base[:240],
                "amount": str(Decimal(str(amount or 0)) + Decimal(str(staff_amount or 0))),
                "paired": staff_expense_id,
                "body": body or None,
                "id": entry_id,
            },
        )
        conn.execute(text("DELETE FROM practice_entries WHERE id = :id"), {"id": staff_entry_id})


def migrate(engine) -> None:
    with engine.begin() as conn:
        if not _table_exists(conn, "practice_travels"):
            conn.execute(
                text(
                    """
                    CREATE TABLE practice_travels (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        user_profile_id INTEGER NOT NULL,
                        project_id INTEGER NOT NULL,
                        staff_id INTEGER NOT NULL,
                        ledger_id INTEGER NOT NULL,
                        km NUMERIC(18, 2) NOT NULL DEFAULT 0,
                        price_per_litre NUMERIC(18, 4) NOT NULL DEFAULT 0,
                        amount NUMERIC(18, 2) NOT NULL DEFAULT 0,
                        occurred_on DATE,
                        notes TEXT,
                        created_at DATETIME,
                        FOREIGN KEY(user_profile_id) REFERENCES user_profiles(id),
                        FOREIGN KEY(project_id) REFERENCES practice_projects(id),
                        FOREIGN KEY(staff_id) REFERENCES practice_staff(id),
                        FOREIGN KEY(ledger_id) REFERENCES practice_ledgers(id)
                    )
                    """
                )
            )
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_practice_travels_user_profile_id ON practice_travels (user_profile_id)"))
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_practice_travels_project_id ON practice_travels (project_id)"))
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_practice_travels_staff_id ON practice_travels (staff_id)"))
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_practice_travels_ledger_id ON practice_travels (ledger_id)"))
        if _table_exists(conn, "practice_projects"):
            pcols = _columns(conn, "practice_projects")
            if "checklist_json" not in pcols:
                conn.execute(text("ALTER TABLE practice_projects ADD COLUMN checklist_json JSON"))
        if not _table_exists(conn, "practice_entries"):
            return
        cols = _columns(conn, "practice_entries")
        if "amount" not in cols:
            conn.execute(text("ALTER TABLE practice_entries ADD COLUMN amount NUMERIC(18, 2)"))
        if "document_id" not in cols:
            conn.execute(text("ALTER TABLE practice_entries ADD COLUMN document_id INTEGER"))
        if "ledger_id" not in cols:
            conn.execute(text("ALTER TABLE practice_entries ADD COLUMN ledger_id INTEGER"))
        if "travel_id" not in cols:
            conn.execute(text("ALTER TABLE practice_entries ADD COLUMN travel_id INTEGER"))
        if "document_ids" not in cols:
            conn.execute(text("ALTER TABLE practice_entries ADD COLUMN document_ids JSON"))
            conn.execute(
                text(
                    "UPDATE practice_entries SET document_ids = '[' || document_id || ']' "
                    "WHERE document_id IS NOT NULL AND document_ids IS NULL"
                )
            )
        if "expense_id" not in cols:
            conn.execute(text("ALTER TABLE practice_entries ADD COLUMN expense_id INTEGER"))
        if "paired_expense_id" not in cols:
            conn.execute(text("ALTER TABLE practice_entries ADD COLUMN paired_expense_id INTEGER"))
        _fold_split_trail_lines(conn)
        if "wage_id" not in cols:
            conn.execute(text("ALTER TABLE practice_entries ADD COLUMN wage_id INTEGER"))
        if "costing_id" not in cols:
            conn.execute(text("ALTER TABLE practice_entries ADD COLUMN costing_id INTEGER"))
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_practice_entries_costing_id ON practice_entries (costing_id)"
                )
            )
        if _table_exists(conn, "practice_wages"):
            wcols = _columns(conn, "practice_wages")
            if "days" not in wcols:
                conn.execute(text("ALTER TABLE practice_wages ADD COLUMN days NUMERIC(12, 2)"))
            if "rate_amount" not in wcols:
                conn.execute(
                    text("ALTER TABLE practice_wages ADD COLUMN rate_amount NUMERIC(18, 2)")
                )
            if "rate_period" not in wcols:
                conn.execute(text("ALTER TABLE practice_wages ADD COLUMN rate_period VARCHAR(20)"))
            if "deductions" not in wcols:
                conn.execute(text("ALTER TABLE practice_wages ADD COLUMN deductions JSON"))
            if "additions" not in wcols:
                conn.execute(text("ALTER TABLE practice_wages ADD COLUMN additions JSON"))
            if "kind" not in wcols:
                conn.execute(
                    text(
                        "ALTER TABLE practice_wages ADD COLUMN kind VARCHAR(20) NOT NULL DEFAULT 'wage'"
                    )
                )
            if "override_reason" not in wcols:
                conn.execute(text("ALTER TABLE practice_wages ADD COLUMN override_reason TEXT"))
            if "ledger_id" not in wcols:
                conn.execute(text("ALTER TABLE practice_wages ADD COLUMN ledger_id INTEGER"))
        if _table_exists(conn, "practice_staff"):
            scols = _columns(conn, "practice_staff")
            if "default_ledger_id" not in scols:
                conn.execute(text("ALTER TABLE practice_staff ADD COLUMN default_ledger_id INTEGER"))
            if "wage_amount" not in scols:
                conn.execute(text("ALTER TABLE practice_staff ADD COLUMN wage_amount NUMERIC(18, 2)"))
            if "wage_period" not in scols:
                conn.execute(
                    text(
                        "ALTER TABLE practice_staff ADD COLUMN wage_period VARCHAR(20) NOT NULL DEFAULT 'week'"
                    )
                )
        if not _table_exists(conn, "practice_staff_loans"):
            conn.execute(
                text(
                    """
                    CREATE TABLE practice_staff_loans (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        user_profile_id INTEGER NOT NULL,
                        staff_id INTEGER NOT NULL,
                        amount NUMERIC(18, 2) NOT NULL,
                        direction VARCHAR(20) NOT NULL DEFAULT 'out',
                        occurred_on DATE,
                        notes TEXT,
                        created_at DATETIME,
                        FOREIGN KEY(user_profile_id) REFERENCES user_profiles(id),
                        FOREIGN KEY(staff_id) REFERENCES practice_staff(id)
                    )
                    """
                )
            )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_practice_staff_loans_user_profile_id "
                    "ON practice_staff_loans (user_profile_id)"
                )
            )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_practice_staff_loans_staff_id "
                    "ON practice_staff_loans (staff_id)"
                )
            )
        if _table_exists(conn, "practice_staff_loans"):
            loan_cols = _columns(conn, "practice_staff_loans")
            if "direction" not in loan_cols:
                conn.execute(
                    text(
                        "ALTER TABLE practice_staff_loans "
                        "ADD COLUMN direction VARCHAR(20) NOT NULL DEFAULT 'out'"
                    )
                )
        if not _table_exists(conn, "practice_staff_hr_notes"):
            conn.execute(
                text(
                    """
                    CREATE TABLE practice_staff_hr_notes (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        user_profile_id INTEGER NOT NULL,
                        staff_id INTEGER NOT NULL,
                        category VARCHAR(30) NOT NULL,
                        body TEXT NOT NULL,
                        occurred_on DATE,
                        created_at DATETIME,
                        updated_at DATETIME,
                        FOREIGN KEY(user_profile_id) REFERENCES user_profiles(id),
                        FOREIGN KEY(staff_id) REFERENCES practice_staff(id)
                    )
                    """
                )
            )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_practice_staff_hr_notes_user_profile_id "
                    "ON practice_staff_hr_notes (user_profile_id)"
                )
            )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_practice_staff_hr_notes_staff_id "
                    "ON practice_staff_hr_notes (staff_id)"
                )
            )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_practice_staff_hr_notes_category "
                    "ON practice_staff_hr_notes (category)"
                )
            )
        if _table_exists(conn, "practice_staff") and _table_exists(conn, "practice_staff_wage_history"):
            conn.execute(
                text(
                    """
                    INSERT INTO practice_staff_wage_history
                        (user_profile_id, staff_id, amount, period, previous_amount, previous_period,
                         kind, effective_on, created_at)
                    SELECT s.user_profile_id, s.id, s.wage_amount, COALESCE(s.wage_period, 'week'),
                           NULL, NULL, 'start', date(s.created_at), CURRENT_TIMESTAMP
                    FROM practice_staff s
                    WHERE s.wage_amount IS NOT NULL
                      AND NOT EXISTS (
                          SELECT 1 FROM practice_staff_wage_history h WHERE h.staff_id = s.id
                      )
                    """
                )
            )
        if "occurred_on" not in cols:
            conn.execute(text("ALTER TABLE practice_entries ADD COLUMN occurred_on DATE"))
            conn.execute(
                text(
                    "UPDATE practice_entries SET occurred_on = date(created_at) "
                    "WHERE occurred_on IS NULL AND created_at IS NOT NULL"
                )
            )
        if "occurred_time" not in cols:
            conn.execute(text("ALTER TABLE practice_entries ADD COLUMN occurred_time VARCHAR(8)"))
        if _table_exists(conn, "practice_expenses"):
            ecols = _columns(conn, "practice_expenses")
            if "vendor_name" not in ecols:
                conn.execute(
                    text("ALTER TABLE practice_expenses ADD COLUMN vendor_name VARCHAR(240)")
                )
            if "supplier_id" not in ecols:
                conn.execute(text("ALTER TABLE practice_expenses ADD COLUMN supplier_id INTEGER"))
                conn.execute(
                    text(
                        """
                        UPDATE practice_expenses
                        SET supplier_id = (
                            SELECT p.id FROM practice_parties p
                            WHERE p.user_profile_id = practice_expenses.user_profile_id
                              AND p.kind = 'supplier'
                              AND lower(p.name) = lower(practice_expenses.vendor_name)
                            LIMIT 1
                        )
                        WHERE supplier_id IS NULL
                          AND vendor_name IS NOT NULL
                          AND trim(vendor_name) != ''
                        """
                    )
                )
        conn.execute(
            text(
                "UPDATE practice_entries SET occurred_on = NULL "
                "WHERE entry_type = 'status' AND title = 'Project opened'"
            )
        )

        def _add_refund_columns(table: str, *, with_staff: bool) -> None:
            if not _table_exists(conn, table):
                return
            cols = _columns(conn, table)
            if "is_refund" not in cols:
                conn.execute(
                    text(
                        f"ALTER TABLE {table} ADD COLUMN is_refund BOOLEAN NOT NULL DEFAULT 0"
                    )
                )
            if with_staff and "staff_id" not in cols:
                conn.execute(text(f"ALTER TABLE {table} ADD COLUMN staff_id INTEGER"))
            if "refund_paid" not in cols:
                conn.execute(
                    text(
                        f"ALTER TABLE {table} ADD COLUMN refund_paid BOOLEAN NOT NULL DEFAULT 0"
                    )
                )
            if "refund_paid_on" not in cols:
                conn.execute(text(f"ALTER TABLE {table} ADD COLUMN refund_paid_on DATE"))

        _add_refund_columns("practice_expenses", with_staff=True)
        _add_refund_columns("practice_wages", with_staff=False)
        _add_refund_columns("practice_travels", with_staff=False)
        if _table_exists(conn, "practice_wages"):
            wage_cols = _columns(conn, "practice_wages")
            if "refund_staff_id" not in wage_cols:
                conn.execute(text("ALTER TABLE practice_wages ADD COLUMN refund_staff_id INTEGER"))
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_practice_wages_refund_staff_id "
                    "ON practice_wages (refund_staff_id)"
                )
            )
            conn.execute(
                text(
                    "UPDATE practice_wages SET refund_staff_id = staff_id "
                    "WHERE is_refund = 1 AND refund_staff_id IS NULL"
                )
            )
        if _table_exists(conn, "practice_expenses"):
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_practice_expenses_staff_id "
                    "ON practice_expenses (staff_id)"
                )
            )
            expense_cols = _columns(conn, "practice_expenses")
            if "quantity" not in expense_cols:
                conn.execute(
                    text(
                        "ALTER TABLE practice_expenses ADD COLUMN quantity NUMERIC(18, 2) "
                        "NOT NULL DEFAULT 1"
                    )
                )
            if "unit_amount" not in expense_cols:
                conn.execute(text("ALTER TABLE practice_expenses ADD COLUMN unit_amount NUMERIC(18, 2)"))
            conn.execute(
                text(
                    "UPDATE practice_expenses SET unit_amount = amount "
                    "WHERE unit_amount IS NULL"
                )
            )

        if _table_exists(conn, "practice_parties"):
            pcols = _columns(conn, "practice_parties")
            if "party_type" not in pcols:
                conn.execute(
                    text(
                        "ALTER TABLE practice_parties ADD COLUMN party_type VARCHAR(20) "
                        "NOT NULL DEFAULT 'individual'"
                    )
                )
            if "business_registration_number" not in pcols:
                conn.execute(
                    text(
                        "ALTER TABLE practice_parties ADD COLUMN business_registration_number VARCHAR(80)"
                    )
                )
            if "logo_path" not in pcols:
                conn.execute(text("ALTER TABLE practice_parties ADD COLUMN logo_path VARCHAR(500)"))
            if "invoice_prefix_override" not in pcols:
                conn.execute(
                    text(
                        "ALTER TABLE practice_parties ADD COLUMN invoice_prefix_override "
                        "BOOLEAN NOT NULL DEFAULT 0"
                    )
                )
            if "invoice_prefix" not in pcols:
                conn.execute(
                    text("ALTER TABLE practice_parties ADD COLUMN invoice_prefix VARCHAR(20)")
                )

        if _table_exists(conn, "practice_documents"):
            dcols = _columns(conn, "practice_documents")
            if "issuer_snapshot" not in dcols:
                conn.execute(text("ALTER TABLE practice_documents ADD COLUMN issuer_snapshot JSON"))
            if "client_snapshot" not in dcols:
                conn.execute(text("ALTER TABLE practice_documents ADD COLUMN client_snapshot JSON"))
            if "bank_snapshot" not in dcols:
                conn.execute(text("ALTER TABLE practice_documents ADD COLUMN bank_snapshot JSON"))
            if "disclaimer_snapshot" not in dcols:
                conn.execute(text("ALTER TABLE practice_documents ADD COLUMN disclaimer_snapshot TEXT"))
            if "vat_enabled" not in dcols:
                conn.execute(
                    text(
                        "ALTER TABLE practice_documents ADD COLUMN vat_enabled BOOLEAN NOT NULL DEFAULT 0"
                    )
                )
            if "vat_rate" not in dcols:
                conn.execute(
                    text(
                        "ALTER TABLE practice_documents ADD COLUMN vat_rate NUMERIC(6, 3) NOT NULL DEFAULT 15"
                    )
                )
            if "subtotal" not in dcols:
                conn.execute(
                    text(
                        "ALTER TABLE practice_documents ADD COLUMN subtotal NUMERIC(18, 2) NOT NULL DEFAULT 0"
                    )
                )
            if "vat_amount" not in dcols:
                conn.execute(
                    text(
                        "ALTER TABLE practice_documents ADD COLUMN vat_amount NUMERIC(18, 2) NOT NULL DEFAULT 0"
                    )
                )
            if "notes_json" not in dcols:
                conn.execute(text("ALTER TABLE practice_documents ADD COLUMN notes_json JSON"))
            if "credit_reason" not in dcols:
                conn.execute(text("ALTER TABLE practice_documents ADD COLUMN credit_reason TEXT"))

        if _table_exists(conn, "practice_document_lines"):
            lcols = _columns(conn, "practice_document_lines")
            if "item" not in lcols:
                conn.execute(
                    text(
                        "ALTER TABLE practice_document_lines ADD COLUMN item VARCHAR(200) NOT NULL DEFAULT ''"
                    )
                )

        if _table_exists(conn, "practice_templates"):
            tcols = _columns(conn, "practice_templates")
            if "number_prefix" not in tcols:
                conn.execute(
                    text(
                        "ALTER TABLE practice_templates ADD COLUMN number_prefix VARCHAR(20) NOT NULL DEFAULT 'QTE'"
                    )
                )
                conn.execute(
                    text("UPDATE practice_templates SET number_prefix = 'INV' WHERE kind = 'invoice'")
                )
            if "number_width" not in tcols:
                conn.execute(
                    text(
                        "ALTER TABLE practice_templates ADD COLUMN number_width INTEGER NOT NULL DEFAULT 3"
                    )
                )
            if "number_next" not in tcols:
                conn.execute(
                    text(
                        "ALTER TABLE practice_templates ADD COLUMN number_next INTEGER NOT NULL DEFAULT 1"
                    )
                )

        if _table_exists(conn, "practice_settings"):
            scols = _columns(conn, "practice_settings")
            if "logo_path" not in scols:
                conn.execute(text("ALTER TABLE practice_settings ADD COLUMN logo_path VARCHAR(500)"))
            if "use_profile_issuer" not in scols:
                conn.execute(
                    text(
                        "ALTER TABLE practice_settings ADD COLUMN use_profile_issuer BOOLEAN NOT NULL DEFAULT 0"
                    )
                )
            if "issuer_json" not in scols:
                conn.execute(text("ALTER TABLE practice_settings ADD COLUMN issuer_json JSON"))
            if "product_markup_defaults" not in scols:
                conn.execute(text("ALTER TABLE practice_settings ADD COLUMN product_markup_defaults JSON"))
            if "ledger_flow_enabled" not in scols:
                conn.execute(
                    text(
                        "ALTER TABLE practice_settings ADD COLUMN ledger_flow_enabled BOOLEAN NOT NULL DEFAULT 1"
                    )
                )
            if "work_flow_enabled" not in scols:
                conn.execute(
                    text(
                        "ALTER TABLE practice_settings ADD COLUMN work_flow_enabled BOOLEAN NOT NULL DEFAULT 1"
                    )
                )
            if "cabinet_flow_enabled" not in scols:
                conn.execute(
                    text(
                        "ALTER TABLE practice_settings ADD COLUMN cabinet_flow_enabled BOOLEAN NOT NULL DEFAULT 1"
                    )
                )
            if "stone_flow_enabled" not in scols:
                conn.execute(
                    text(
                        "ALTER TABLE practice_settings ADD COLUMN stone_flow_enabled BOOLEAN NOT NULL DEFAULT 1"
                    )
                )
            added_shared_vat = False
            if "vat_enabled" not in scols:
                conn.execute(
                    text(
                        "ALTER TABLE practice_settings ADD COLUMN vat_enabled BOOLEAN NOT NULL DEFAULT 0"
                    )
                )
                added_shared_vat = True
            if "vat_rate" not in scols:
                conn.execute(
                    text(
                        "ALTER TABLE practice_settings ADD COLUMN vat_rate NUMERIC(6, 3) NOT NULL DEFAULT 15"
                    )
                )
                added_shared_vat = True
            # One-time lift from the old per-template VAT fields.
            if added_shared_vat and _table_exists(conn, "practice_templates"):
                conn.execute(
                    text(
                        """
                        UPDATE practice_settings
                        SET vat_enabled = COALESCE((
                            SELECT MAX(CASE WHEN t.vat_enabled THEN 1 ELSE 0 END)
                            FROM practice_templates t
                            WHERE t.user_profile_id = practice_settings.user_profile_id
                        ), 0),
                        vat_rate = COALESCE((
                            SELECT t.vat_rate FROM practice_templates t
                            WHERE t.user_profile_id = practice_settings.user_profile_id
                              AND t.vat_enabled = 1
                            ORDER BY CASE t.kind WHEN 'quote' THEN 0 ELSE 1 END
                            LIMIT 1
                        ), (
                            SELECT t.vat_rate FROM practice_templates t
                            WHERE t.user_profile_id = practice_settings.user_profile_id
                            ORDER BY CASE t.kind WHEN 'quote' THEN 0 ELSE 1 END
                            LIMIT 1
                        ), 15)
                        """
                    )
                )

        if _table_exists(conn, "practice_stock_items"):
            icols = _columns(conn, "practice_stock_items")
            if "category" not in icols:
                conn.execute(text("ALTER TABLE practice_stock_items ADD COLUMN category VARCHAR(80)"))
            if "family" not in icols:
                conn.execute(
                    text(
                        "ALTER TABLE practice_stock_items ADD COLUMN family VARCHAR(32) DEFAULT 'quantitative'"
                    )
                )
            conn.execute(
                text(
                    """
                    UPDATE practice_stock_items
                    SET family = 'quantitative'
                    WHERE family IS NULL OR TRIM(family) = ''
                    """
                )
            )
            sheet_cols = _columns(conn, "practice_stock_items")
            for col, ddl in (
                ("supplier_code", "VARCHAR(80)"),
                ("stock_code", "VARCHAR(80)"),
                ("max_length_mm", "NUMERIC(18, 2)"),
                ("max_width_mm", "NUMERIC(18, 2)"),
                ("thickness_mm", "NUMERIC(18, 2)"),
                ("cut_and_edge", "BOOLEAN NOT NULL DEFAULT 0"),
                ("has_grain", "BOOLEAN NOT NULL DEFAULT 0"),
                ("allow_turn", "BOOLEAN NOT NULL DEFAULT 1"),
                ("image_path", "VARCHAR(500)"),
                ("price_basis", "VARCHAR(32)"),
                ("linked_labour", "JSON"),
            ):
                if col not in sheet_cols:
                    conn.execute(text(f"ALTER TABLE practice_stock_items ADD COLUMN {col} {ddl}"))
            if "price_basis" in _columns(conn, "practice_stock_items"):
                conn.execute(
                    text(
                        """
                        UPDATE practice_stock_items
                        SET price_basis = 'whole'
                        WHERE family = 'timber' AND (price_basis IS NULL OR TRIM(price_basis) = '')
                        """
                    )
                )
                conn.execute(
                    text(
                        """
                        UPDATE practice_stock_items
                        SET price_basis = 'square_meter'
                        WHERE family = 'square_meter' AND (price_basis IS NULL OR TRIM(price_basis) = '')
                        """
                    )
                )
                conn.execute(
                    text(
                        """
                        UPDATE practice_stock_items
                        SET price_basis = 'meter'
                        WHERE family = 'linear_meter' AND (price_basis IS NULL OR TRIM(price_basis) = '')
                        """
                    )
                )
            if "markup_percent" not in icols:
                conn.execute(
                    text("ALTER TABLE practice_stock_items ADD COLUMN markup_percent NUMERIC(10, 2)")
                )
            if "markup_percent" in _columns(conn, "practice_stock_items"):
                conn.execute(
                    text(
                        """
                        UPDATE practice_stock_items
                        SET markup_percent = ROUND(
                            (retail_price - cost_price) * 100.0 / cost_price, 2
                        )
                        WHERE cost_price IS NOT NULL AND cost_price > 0
                          AND retail_price IS NOT NULL AND retail_price > 0
                          AND markup_percent IS NULL
                        """
                    )
                )
                conn.execute(
                    text(
                        """
                        UPDATE practice_stock_items
                        SET markup_percent = NULL
                        WHERE retail_price IS NULL OR retail_price = 0
                        """
                    )
                )

        if _table_exists(conn, "user_profiles") and _table_exists(conn, "ledgers"):
            profiles = conn.execute(text("SELECT id FROM user_profiles")).fetchall()
            for (pid,) in profiles:
                exists = conn.execute(
                    text(
                        "SELECT 1 FROM ledgers WHERE user_profile_id = :p AND name = :n"
                    ),
                    {"p": pid, "n": "Sales / Invoice Income"},
                ).fetchone()
                if not exists:
                    conn.execute(
                        text(
                            "INSERT INTO ledgers "
                            "(user_profile_id, name, type, is_system, is_archived, sort_order, created_at, updated_at) "
                            "VALUES (:p, :n, 'income', 1, 0, 45, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"
                        ),
                        {"p": pid, "n": "Sales / Invoice Income"},
                    )

        if not _table_exists(conn, "practice_project_budget_lines"):
            conn.execute(
                text(
                    """
                    CREATE TABLE practice_project_budget_lines (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        user_profile_id INTEGER NOT NULL,
                        project_id INTEGER NOT NULL,
                        sort_order INTEGER NOT NULL DEFAULT 0,
                        description VARCHAR(240) NOT NULL DEFAULT '',
                        quantity NUMERIC(18, 2) NOT NULL DEFAULT 1,
                        value NUMERIC(18, 2) NOT NULL DEFAULT 0,
                        group_label VARCHAR(80),
                        created_at DATETIME,
                        FOREIGN KEY(user_profile_id) REFERENCES user_profiles(id),
                        FOREIGN KEY(project_id) REFERENCES practice_projects(id)
                    )
                    """
                )
            )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_practice_project_budget_lines_user_profile_id "
                    "ON practice_project_budget_lines (user_profile_id)"
                )
            )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_practice_project_budget_lines_project_id "
                    "ON practice_project_budget_lines (project_id)"
                )
            )
        if _table_exists(conn, "practice_project_budget_lines"):
            if "group_label" not in _columns(conn, "practice_project_budget_lines"):
                conn.execute(
                    text("ALTER TABLE practice_project_budget_lines ADD COLUMN group_label VARCHAR(80)")
                )
            if "is_heading" not in _columns(conn, "practice_project_budget_lines"):
                conn.execute(
                    text(
                        "ALTER TABLE practice_project_budget_lines "
                        "ADD COLUMN is_heading BOOLEAN NOT NULL DEFAULT 0"
                    )
                )
            if "section" not in _columns(conn, "practice_project_budget_lines"):
                conn.execute(
                    text(
                        "ALTER TABLE practice_project_budget_lines "
                        "ADD COLUMN section VARCHAR(16) NOT NULL DEFAULT 'cost'"
                    )
                )

        if not _table_exists(conn, "practice_project_budgets"):
            conn.execute(
                text(
                    """
                    CREATE TABLE practice_project_budgets (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        user_profile_id INTEGER NOT NULL,
                        project_id INTEGER NOT NULL,
                        income_source VARCHAR(16) NOT NULL DEFAULT 'quotes',
                        quoted_amount NUMERIC(18, 2),
                        FOREIGN KEY(user_profile_id) REFERENCES user_profiles(id),
                        FOREIGN KEY(project_id) REFERENCES practice_projects(id),
                        UNIQUE (user_profile_id, project_id)
                    )
                    """
                )
            )

        if not _table_exists(conn, "practice_project_raw_cost_lines"):
            conn.execute(
                text(
                    """
                    CREATE TABLE practice_project_raw_cost_lines (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        user_profile_id INTEGER NOT NULL,
                        project_id INTEGER NOT NULL,
                        sort_order INTEGER NOT NULL DEFAULT 0,
                        description VARCHAR(240) NOT NULL DEFAULT '',
                        group_label VARCHAR(80),
                        is_heading BOOLEAN NOT NULL DEFAULT 0,
                        supplier_cost NUMERIC(18, 2) NOT NULL DEFAULT 0,
                        quantity NUMERIC(18, 2) NOT NULL DEFAULT 1,
                        markup_percent NUMERIC(8, 2) NOT NULL DEFAULT 0,
                        section VARCHAR(16) NOT NULL DEFAULT 'materials',
                        created_at DATETIME,
                        FOREIGN KEY(user_profile_id) REFERENCES user_profiles(id),
                        FOREIGN KEY(project_id) REFERENCES practice_projects(id)
                    )
                    """
                )
            )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_practice_project_raw_cost_lines_user_profile_id "
                    "ON practice_project_raw_cost_lines (user_profile_id)"
                )
            )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_practice_project_raw_cost_lines_project_id "
                    "ON practice_project_raw_cost_lines (project_id)"
                )
            )
        if _table_exists(conn, "practice_project_raw_cost_lines"):
            if "section" not in _columns(conn, "practice_project_raw_cost_lines"):
                conn.execute(
                    text(
                        "ALTER TABLE practice_project_raw_cost_lines "
                        "ADD COLUMN section VARCHAR(16) NOT NULL DEFAULT 'materials'"
                    )
                )

        if not _table_exists(conn, "practice_project_groups"):
            conn.execute(
                text(
                    """
                    CREATE TABLE practice_project_groups (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        user_profile_id INTEGER NOT NULL,
                        name VARCHAR(120) NOT NULL,
                        created_at DATETIME,
                        updated_at DATETIME,
                        FOREIGN KEY(user_profile_id) REFERENCES user_profiles(id)
                    )
                    """
                )
            )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_practice_project_groups_user_profile_id "
                    "ON practice_project_groups (user_profile_id)"
                )
            )
        if _table_exists(conn, "practice_projects"):
            if "group_id" not in _columns(conn, "practice_projects"):
                conn.execute(text("ALTER TABLE practice_projects ADD COLUMN group_id INTEGER"))
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_practice_projects_group_id "
                    "ON practice_projects (group_id)"
                )
            )

    _retarget_practice_ledger_fks(engine)
    _import_workflow_ledgers(engine)


def _import_workflow_ledgers(engine) -> None:
    """Copy Ledger Flow income/expense ledgers into Work Flow once, then remap ids."""
    with engine.connect() as conn:
        if not _table_exists(conn, "practice_ledgers") or not _table_exists(conn, "ledgers"):
            return
        conn.execute(text("PRAGMA foreign_keys=OFF"))
        conn.commit()
        trans = conn.begin()
        try:
            _import_workflow_ledgers_tx(conn)
            trans.commit()
        except Exception:
            trans.rollback()
            raise


def _import_workflow_ledgers_tx(conn) -> None:
    conn.execute(text("PRAGMA foreign_keys=OFF"))
    if not _table_exists(conn, "practice_ledgers") or not _table_exists(conn, "ledgers"):
        return
    if not _table_exists(conn, "practice_meta"):
        conn.execute(
            text("CREATE TABLE practice_meta (key VARCHAR(80) PRIMARY KEY, value TEXT)")
        )
    done = conn.execute(
        text("SELECT value FROM practice_meta WHERE key = 'workflow_ledgers_imported'")
    ).fetchone()
    sources = conn.execute(
        text(
            "SELECT id, user_profile_id, name, type, is_archived, sort_order "
            "FROM ledgers WHERE type IN ('income', 'expense')"
        )
    ).fetchall()
    existing = {
        (int(r[0]), int(r[1]))
        for r in conn.execute(
            text(
                "SELECT user_profile_id, source_ledger_id FROM practice_ledgers "
                "WHERE source_ledger_id IS NOT NULL"
            )
        ).fetchall()
    }
    for lid, pid, name, typ, archived, sort_order in sources:
        if (int(pid), int(lid)) in existing:
            continue
        conn.execute(
            text(
                "INSERT INTO practice_ledgers "
                "(user_profile_id, name, type, is_archived, sort_order, source_ledger_id, created_at, updated_at) "
                "VALUES (:pid, :name, :type, :arch, :sort, :src, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"
            ),
            {
                "pid": pid,
                "name": name,
                "type": typ,
                "arch": 1 if archived else 0,
                "sort": sort_order or 0,
                "src": lid,
            },
        )
    if done:
        return
    conn.execute(text("PRAGMA foreign_keys=OFF"))
    if _table_exists(conn, "practice_expenses"):
        conn.execute(
            text(
                """
                UPDATE practice_expenses
                SET ledger_id = (
                    SELECT pl.id FROM practice_ledgers pl
                    WHERE pl.source_ledger_id = practice_expenses.ledger_id
                      AND pl.user_profile_id = practice_expenses.user_profile_id
                )
                WHERE EXISTS (
                    SELECT 1 FROM practice_ledgers pl
                    WHERE pl.source_ledger_id = practice_expenses.ledger_id
                      AND pl.user_profile_id = practice_expenses.user_profile_id
                      AND pl.id != practice_expenses.ledger_id
                )
                """
            )
        )
    if _table_exists(conn, "practice_documents"):
        conn.execute(
            text(
                """
                UPDATE practice_documents
                SET income_ledger_id = (
                    SELECT pl.id FROM practice_ledgers pl
                    WHERE pl.source_ledger_id = practice_documents.income_ledger_id
                      AND pl.user_profile_id = practice_documents.user_profile_id
                )
                WHERE income_ledger_id IS NOT NULL
                  AND EXISTS (
                    SELECT 1 FROM practice_ledgers pl
                    WHERE pl.source_ledger_id = practice_documents.income_ledger_id
                      AND pl.user_profile_id = practice_documents.user_profile_id
                      AND pl.id != practice_documents.income_ledger_id
                )
                """
            )
        )
    if _table_exists(conn, "practice_wages"):
        conn.execute(
            text(
                """
                UPDATE practice_wages
                SET ledger_id = (
                    SELECT pl.id FROM practice_ledgers pl
                    WHERE pl.user_profile_id = practice_wages.user_profile_id
                      AND pl.type = 'expense'
                      AND pl.is_archived = 0
                      AND (
                        lower(pl.name) LIKE '%wage%'
                        OR lower(pl.name) LIKE '%salar%'
                      )
                    ORDER BY pl.id
                    LIMIT 1
                )
                WHERE ledger_id IS NULL
                """
            )
        )
    if _table_exists(conn, "practice_costing_lines"):
        ccols = _columns(conn, "practice_costing_lines")
        if "auto_group" not in ccols:
            conn.execute(
                text(
                    "ALTER TABLE practice_costing_lines "
                    "ADD COLUMN auto_group BOOLEAN NOT NULL DEFAULT 1"
                )
            )
            conn.execute(
                text(
                    """
                    UPDATE practice_costing_lines
                    SET auto_group = 0
                    WHERE group_label IS NOT NULL AND trim(group_label) != ''
                    """
                )
            )
        ccols = _columns(conn, "practice_costing_lines")
        if "rate_mode" not in ccols:
            conn.execute(text("ALTER TABLE practice_costing_lines ADD COLUMN rate_mode VARCHAR(20)"))
    if not _table_exists(conn, "practice_admin_folders"):
        conn.execute(
            text(
                """
                CREATE TABLE practice_admin_folders (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_profile_id INTEGER NOT NULL,
                    parent_id INTEGER,
                    name VARCHAR(80) NOT NULL,
                    created_at DATETIME,
                    updated_at DATETIME,
                    FOREIGN KEY(user_profile_id) REFERENCES user_profiles(id),
                    FOREIGN KEY(parent_id) REFERENCES practice_admin_folders(id)
                )
                """
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_practice_admin_folders_user_profile_id "
                "ON practice_admin_folders (user_profile_id)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_practice_admin_folders_parent_id "
                "ON practice_admin_folders (parent_id)"
            )
        )
    if not _table_exists(conn, "practice_admin_documents"):
        conn.execute(
            text(
                """
                CREATE TABLE practice_admin_documents (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_profile_id INTEGER NOT NULL,
                    folder_id INTEGER,
                    label VARCHAR(160) NOT NULL,
                    original_filename VARCHAR(240) NOT NULL,
                    stored_path VARCHAR(400) NOT NULL,
                    content_type VARCHAR(120) NOT NULL,
                    size_bytes INTEGER NOT NULL DEFAULT 0,
                    created_at DATETIME,
                    updated_at DATETIME,
                    FOREIGN KEY(user_profile_id) REFERENCES user_profiles(id),
                    FOREIGN KEY(folder_id) REFERENCES practice_admin_folders(id)
                )
                """
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_practice_admin_documents_user_profile_id "
                "ON practice_admin_documents (user_profile_id)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_practice_admin_documents_folder_id "
                "ON practice_admin_documents (folder_id)"
            )
        )
    conn.execute(
        text(
            "INSERT INTO practice_meta (key, value) VALUES ('workflow_ledgers_imported', '1')"
        )
    )
