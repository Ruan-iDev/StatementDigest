"""Database engine and session management.

The working file is always the local SQLite database. Supabase receives changed
rows from a background sync and is never on the request path.
"""

from collections.abc import Generator

from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, declarative_base, sessionmaker

from app.config import DATA_DIR, get_settings, ensure_data_dirs

ensure_data_dirs()
settings = get_settings()


def make_engine(url: str):
    if url.startswith("sqlite"):
        eng = create_engine(url, connect_args={"check_same_thread": False}, echo=False)

        @event.listens_for(eng, "connect")
        def _set_sqlite_pragma(dbapi_connection, connection_record) -> None:
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.execute("PRAGMA journal_mode=WAL")
            cursor.close()

        return eng
    return create_engine(url, pool_pre_ping=True, connect_args={"connect_timeout": 10})


def active_database_url() -> str:
    """Desktop requests use the local file. The hosted phone site keeps its own empty file."""
    if settings.hosted:
        return f"sqlite:///{(DATA_DIR / 'flow-host.db').as_posix()}"
    return settings.database_url


engine = make_engine(active_database_url())
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def rebind_engine(url: str) -> None:
    """Cloud setup still calls this. Requests stay on the local file."""
    return


def get_db() -> Generator[Session, None, None]:
    """Desktop requests stay on the local file. A hosted phone session uses that client's database."""
    from app.hosted_tenants import hosted_engine
    from app.mobile_session import mobile_engine

    bound = hosted_engine.get()
    if bound is None:
        bound = mobile_engine.get()
    if bound is not None:
        db = sessionmaker(autocommit=False, autoflush=False, bind=bound)()
        db.info["mobile_cloud"] = True
    else:
        db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def init_db() -> None:
    """Create tables, migrate schema, seed starter data."""
    # Import models so metadata is populated. Sync tables are included.
    from app.services import cloud_sync
    from app import models  # noqa: F401
    from app.modules.registry import import_module_models, migrate_modules
    from app.migrate_schema import migrate_schema
    from app.seed import seed_if_empty

    import_module_models()

    Base.metadata.create_all(bind=engine)
    if engine.dialect.name == "sqlite":
        migrate_schema(engine)
        migrate_modules(engine)
    db = SessionLocal()
    try:
        seed_if_empty(db)
    finally:
        db.close()
    cloud_sync.accept_user_changes()
