"""Copy rows between databases and keep the cloud status free of secrets."""

from sqlalchemy import Boolean, JSON, ForeignKey, Integer, String, create_engine, text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from app.cloud_link_store import postgres_url, public_view
from app.services.cloud_copy import copy_tables, table_counts


class Base(DeclarativeBase):
    pass


class Parent(Base):
    __tablename__ = "parents"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(40))
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    payload: Mapped[dict] = mapped_column(JSON)


class Child(Base):
    __tablename__ = "children"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    parent_id: Mapped[int] = mapped_column(ForeignKey("parents.id"))
    label: Mapped[str] = mapped_column(String(40))


def test_copy_tables_keeps_counts_and_values():
    src = create_engine("sqlite://")
    dst = create_engine("sqlite://")
    Base.metadata.create_all(src)
    Base.metadata.create_all(dst)
    with src.begin() as conn:
        conn.execute(
            Parent.__table__.insert(),
            [{"id": 1, "name": "Books", "active": 0, "payload": {"kept": True}}],
        )
        conn.execute(Child.__table__.insert(), [{"id": 4, "parent_id": 1, "label": "Invoice"}])

    tables = [Parent.__table__, Child.__table__]
    counts = copy_tables(src, dst, tables)
    assert counts == {"parents": 1, "children": 1}
    assert table_counts(dst, tables) == counts
    with dst.connect() as conn:
        row = conn.execute(Parent.__table__.select()).mappings().one()
    assert row["name"] == "Books"
    assert row["active"] in (False, 0)
    assert row["payload"]["kept"] is True


def test_copy_fills_a_column_the_local_file_does_not_have_yet():
    src = create_engine("sqlite://")
    dst = create_engine("sqlite://")
    with src.begin() as conn:
        conn.execute(text("CREATE TABLE parents (id INTEGER PRIMARY KEY, name VARCHAR(40), payload TEXT)"))
        conn.execute(
            text("INSERT INTO parents (id, name, payload) VALUES (1, 'Books', '{\"kept\": true}')")
        )
        conn.execute(text("CREATE TABLE children (id INTEGER PRIMARY KEY, parent_id INTEGER, label VARCHAR(40))"))
        conn.execute(text("INSERT INTO children (id, parent_id, label) VALUES (4, 1, 'Invoice')"))
    Base.metadata.create_all(dst)
    tables = [Parent.__table__, Child.__table__]
    assert copy_tables(src, dst, tables) == {"parents": 1, "children": 1}
    with dst.connect() as conn:
        row = conn.execute(Parent.__table__.select()).mappings().one()
    assert row["active"] in (True, 1)
    assert row["payload"]["kept"] is True


def test_join_finds_the_named_flow_database():
    from app.services.cloud_provision import _flow_projects, _query_rows

    projects = _flow_projects(
        [
            {"name": "Other", "ref": "aaaaaaaaaaaaaaaaaaaa", "status": "ACTIVE_HEALTHY"},
            {"name": "Flow", "ref": "bbbbbbbbbbbbbbbbbbbb", "status": "INACTIVE"},
            {"name": "Flow", "ref": "cccccccccccccccccccc", "status": "ACTIVE_HEALTHY"},
        ]
    )
    assert [row["ref"] for row in projects] == ["cccccccccccccccccccc", "bbbbbbbbbbbbbbbbbbbb"]
    assert _query_rows([{"db_password": "kept"}]) == [{"db_password": "kept"}]
    assert _query_rows({"rows": [{"db_user": "postgres"}]}) == [{"db_user": "postgres"}]


def test_public_status_hides_the_token_and_password():
    view = public_view(
        {
            "mode": "cloud",
            "status": "approved",
            "token": {"access_token": "secret-access", "refresh_token": "secret-refresh"},
            "db_password": "secret-db",
            "oauth_verifier": "secret-verifier",
            "phase": "link",
            "organizations": [{"slug": "acme", "name": "Acme"}],
        },
        configured=True,
        redirect_uri="https://127.0.0.1:8473/api/cloud-link/callback",
    )
    blob = str(view)
    assert "secret-access" not in blob
    assert "secret-refresh" not in blob
    assert "secret-db" not in blob
    assert "secret-verifier" not in blob
    assert view["organizations"] == [{"slug": "acme", "name": "Acme"}]
    assert view["live"] is False


def test_postgres_url_quotes_the_password():
    url = postgres_url("postgres.abc", "p@ss/word", "db.example.com", 5432)
    assert "p%40ss%2Fword" in url
    assert "postgres.abc" in url
    assert url.startswith("postgresql+psycopg://")
