"""Create the client's Flow database and copy this PC once the link is approved."""

from __future__ import annotations

import base64
import logging
import os
import secrets
import threading
import time
from datetime import datetime, timezone

import httpx
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

from app.cloud_link_store import live_database_url, load, postgres_url, save
from app.config import DB_PATH, get_settings

logger = logging.getLogger(__name__)

_API = "https://api.supabase.com"
_LOCK = threading.Lock()
_RUNNING = False


class CloudError(Exception):
    """A message that is safe to show on the setup modal."""


def _write(**fields) -> dict:
    data = load()
    data.update(fields)
    save(data)
    return data


def _fail(message: str, phase: str = "prepare") -> None:
    _write(status="error", phase=phase, error=message, detail=message)


def _safe_failure(exc: BaseException) -> str:
    """Exception class and SQLSTATE only. The message can contain the database password."""
    origin = getattr(exc, "orig", exc)
    code = getattr(origin, "sqlstate", None) or getattr(origin, "pgcode", None) or ""
    diag = getattr(origin, "diag", None)
    primary = getattr(diag, "message_primary", "") if diag is not None else ""
    if not isinstance(primary, str):
        primary = ""
    primary = " ".join(primary.split())[:180]
    if any(word in primary.lower() for word in ("password", "token", "secret", "bearer", "://")):
        primary = ""
    return f"{type(origin).__name__} {code} {primary}".strip()


def resume_interrupted() -> None:
    """A restart mid-setup should let the modal continue, not stay stuck."""
    if os.environ.get("PYTEST_CURRENT_TEST"):
        return
    data = load()
    if data.get("status") == "provisioning":
        data["status"] = "approved"
        data["phase"] = "link"
        data["error"] = None
        data["detail"] = "Flow stopped while preparing the database. It will continue."
        save(data)
        data = load()
    if data.get("status") == "joining":
        start_join()
        return
    if data.get("status") == "live":
        threading.Thread(target=publish_device_link, name="cloud-publish", daemon=True).start()
        return
    if data.get("status") != "approved" or data.get("mode") != "cloud":
        return
    token = data.get("token") if isinstance(data.get("token"), dict) else {}
    if not token.get("access_token") and not token.get("refresh_token"):
        return
    start_prepare("")


def _refresh(data: dict) -> str:
    token = data.get("token") if isinstance(data.get("token"), dict) else {}
    access = token.get("access_token")
    expires = token.get("expires_at")
    now = time.time()
    if isinstance(access, str) and access and (
        not isinstance(expires, (int, float)) or float(expires) - now > 90
    ):
        return access
    refresh = token.get("refresh_token")
    if not isinstance(refresh, str) or not refresh:
        raise CloudError("The Supabase approval has expired. Press Link Supabase again.")
    settings = get_settings()
    client_id = settings.supabase_oauth_client_id.strip()
    client_secret = settings.supabase_oauth_client_secret.strip()
    if not client_id or not client_secret:
        raise CloudError("This copy of Flow does not have the Supabase app connected yet.")
    basic = base64.b64encode(f"{client_id}:{client_secret}".encode("utf-8")).decode("ascii")
    try:
        response = httpx.post(
            f"{_API}/v1/oauth/token",
            headers={
                "Authorization": f"Basic {basic}",
                "Accept": "application/json",
                "Content-Type": "application/x-www-form-urlencoded",
            },
            data={"grant_type": "refresh_token", "refresh_token": refresh},
            timeout=30,
        )
    except httpx.HTTPError as exc:
        raise CloudError("Flow could not reach Supabase. Press Try again.") from exc
    if response.status_code >= 400:
        raise CloudError("The Supabase approval has expired. Press Link Supabase again.")
    payload = response.json()
    new_access = payload.get("access_token")
    if not isinstance(new_access, str) or not new_access:
        raise CloudError("The Supabase approval has expired. Press Link Supabase again.")
    new_refresh = payload.get("refresh_token")
    expires_in = payload.get("expires_in")
    expires_at = None
    if isinstance(expires_in, int | float):
        expires_at = time.time() + float(expires_in)
    data["token"] = {
        "access_token": new_access,
        "refresh_token": new_refresh if isinstance(new_refresh, str) and new_refresh else refresh,
        "expires_at": expires_at,
    }
    save(data)
    return new_access


def _message_from(response: httpx.Response) -> str:
    try:
        body = response.json()
    except ValueError:
        return ""
    if not isinstance(body, dict):
        return ""
    message = body.get("message") or body.get("error") or ""
    if not isinstance(message, str):
        return ""
    message = " ".join(message.split())[:240]
    lowered = message.lower()
    if any(word in lowered for word in ("password", "bearer", "token", "secret", "key")):
        return ""
    return message


def _api(method: str, path: str, token: str, body: dict | None = None):
    try:
        response = httpx.request(
            method,
            f"{_API}{path}",
            headers={"Authorization": f"Bearer {token}", "Accept": "application/json"},
            json=body,
            timeout=60,
        )
    except httpx.HTTPError as exc:
        raise CloudError("Flow could not reach Supabase. Press Try again.") from exc
    if response.status_code == 401:
        raise CloudError("The Supabase approval has expired. Press Link Supabase again.")
    if response.status_code == 402:
        raise CloudError("This Supabase account cannot create another free database yet.")
    if response.status_code == 403:
        raise CloudError(
            "Flow does not have permission to create the database. Link Supabase again."
        )
    if response.status_code >= 400:
        message = _message_from(response)
        raise CloudError(message or "Supabase did not accept the database setup. Press Try again.")
    if not response.content:
        return {}
    return response.json()


def _organizations(payload) -> list[dict[str, str]]:
    rows = payload if isinstance(payload, list) else []
    if isinstance(payload, dict):
        rows = payload.get("organizations") or payload.get("items") or []
    found: list[dict[str, str]] = []
    if not isinstance(rows, list):
        return found
    for row in rows:
        if not isinstance(row, dict):
            continue
        slug = row.get("slug") or row.get("id")
        name = row.get("name") or slug
        if isinstance(slug, str) and slug:
            found.append({"slug": slug, "name": name if isinstance(name, str) and name else slug})
    return found


def _ping(url: str) -> bool:
    engine = create_engine(url, pool_pre_ping=True, connect_args={"connect_timeout": 8})
    try:
        with engine.connect() as conn:
            conn.execute(text("select 1"))
        return True
    except Exception:
        return False
    finally:
        engine.dispose()


def _candidate_urls(ref: str, password: str, project: dict, token: str) -> list[tuple[str, str, str, int]]:
    database = project.get("database") if isinstance(project.get("database"), dict) else {}
    host = database.get("host") if isinstance(database.get("host"), str) else ""
    region = project.get("region") if isinstance(project.get("region"), str) else ""
    found: list[tuple[str, str, str, int]] = []
    if host:
        found.append(("postgres", password, host, 5432))
    else:
        found.append(("postgres", password, f"db.{ref}.supabase.co", 5432))
    try:
        pooler = _api("GET", f"/v1/projects/{ref}/config/database/pooler", token)
    except CloudError:
        pooler = []
    rows = pooler if isinstance(pooler, list) else []
    if isinstance(pooler, dict):
        rows = pooler.get("pooler") or pooler.get("databases") or []
    if isinstance(rows, list):
        for row in rows:
            if not isinstance(row, dict):
                continue
            pool_host = row.get("db_host") or row.get("host")
            pool_user = row.get("db_user") or row.get("user") or f"postgres.{ref}"
            pool_port = row.get("db_port") or row.get("port") or 5432
            if isinstance(pool_host, str) and pool_host and isinstance(pool_user, str):
                try:
                    port = int(pool_port)
                except (TypeError, ValueError):
                    port = 5432
                found.append((pool_user, password, pool_host, port))
    if region:
        found.append((f"postgres.{ref}", password, f"aws-0-{region}.pooler.supabase.com", 5432))
        found.append((f"postgres.{ref}", password, f"aws-0-{region}.pooler.supabase.com", 6543))
    unique: list[tuple[str, str, str, int]] = []
    seen: set[tuple[str, str, int]] = set()
    for user, secret, item_host, port in found:
        key = (user, item_host, port)
        if key in seen:
            continue
        seen.add(key)
        unique.append((user, secret, item_host, port))
    return unique


def _connect(ref: str, password: str, project: dict, token: str) -> tuple[str, str, str, int]:
    last_error = CloudError("Flow could not reach the Supabase database yet. Press Try again.")
    for _attempt in range(8):
        for user, secret, host, port in _candidate_urls(ref, password, project, token):
            url = postgres_url(user, secret, host, port)
            if _ping(url):
                return user, host, url, port
        time.sleep(5)
        try:
            project = _api("GET", f"/v1/projects/{ref}", token)
        except CloudError as exc:
            last_error = exc
    raise last_error


def _wait_until_ready(ref: str, token: str) -> dict:
    deadline = time.time() + 480
    while time.time() < deadline:
        project = _api("GET", f"/v1/projects/{ref}", token)
        status = project.get("status") if isinstance(project, dict) else ""
        label = status if isinstance(status, str) and status else "starting"
        _write(status="provisioning", phase="waiting", error=None, detail=f"Supabase is creating the database ({label}).")
        if status == "ACTIVE_HEALTHY":
            return project
        if status in {"INIT_FAILED", "REMOVED", "RESTORE_FAILED", "PAUSE_FAILED"}:
            raise CloudError("Supabase could not create the database. Press Try again.")
        time.sleep(5)
    raise CloudError("Supabase is still creating the database. Press Try again.")


def _schema_and_copy(url: str) -> None:
    import app.models  # noqa: F401
    from app.database import Base, make_engine
    from app.modules.registry import import_module_models
    from app.seed import seed_if_empty
    from app.services.cloud_copy import copy_tables, table_counts

    import_module_models()
    tables = list(Base.metadata.sorted_tables)
    _write(status="provisioning", phase="schema", error=None, detail="Building the tables.")
    cloud = make_engine(url)
    local = None
    try:
        Base.metadata.create_all(bind=cloud)
        local_counts = {table.name: 0 for table in tables}
        if DB_PATH.is_file():
            local = create_engine(f"sqlite:///{DB_PATH.as_posix()}", connect_args={"check_same_thread": False})
            local_counts = table_counts(local, tables)
        if sum(local_counts.values()) > 0 and local is not None:
            _write(status="provisioning", phase="copying", error=None, detail="Copying the books on this PC.")
            cloud_counts = table_counts(cloud, tables)
            if cloud_counts != local_counts:
                copy_tables(local, cloud, tables)
                _write(status="provisioning", phase="checking", error=None, detail="Checking the cloud copy.")
                cloud_counts = table_counts(cloud, tables)
                mismatched = [name for name, count in local_counts.items() if cloud_counts.get(name) != count]
                if mismatched:
                    raise CloudError("The cloud copy does not match this PC. Press Try again.")
        else:
            _write(status="provisioning", phase="schema", error=None, detail="Creating an empty database.")
            seed_session = sessionmaker(bind=cloud)()
            try:
                seed_if_empty(seed_session)
            finally:
                seed_session.close()
    finally:
        cloud.dispose()
        if local is not None:
            local.dispose()


def _provision(organization_slug: str) -> None:
    data = load()
    if data.get("status") == "live":
        return
    token = _refresh(data)
    data = load()
    if organization_slug:
        data["organization_slug"] = organization_slug
        save(data)
    slug = data.get("organization_slug") if isinstance(data.get("organization_slug"), str) else ""
    if not slug:
        orgs = _organizations(_api("GET", "/v1/organizations", token))
        if not orgs:
            raise CloudError("Supabase did not show an organization for this account.")
        if len(orgs) > 1:
            _write(
                status="approved",
                phase="choose-organization",
                organizations=orgs,
                error=None,
                detail="Choose the Supabase organization for the Flow database.",
            )
            return
        slug = orgs[0]["slug"]
        _write(organization_slug=slug, organizations=orgs)
        data = load()
    ref = data.get("project_ref") if isinstance(data.get("project_ref"), str) else ""
    password = data.get("db_password") if isinstance(data.get("db_password"), str) else ""
    if not ref or not password:
        _write(status="provisioning", phase="creating", error=None, detail="Creating the Flow database in Supabase.")
        password = secrets.token_urlsafe(30) + "Aa1!"
        created = _api(
            "POST",
            "/v1/projects",
            token,
            {
                "name": "Flow",
                "organization_slug": slug,
                "db_pass": password,
                "region_selection": {"type": "smartGroup", "code": "emea"},
            },
        )
        ref = created.get("ref") if isinstance(created, dict) else ""
        if not isinstance(ref, str) or not ref:
            ref = created.get("id") if isinstance(created, dict) else ""
        if not isinstance(ref, str) or not ref:
            raise CloudError("Supabase did not return the new database. Press Try again.")
        region = created.get("region") if isinstance(created, dict) and isinstance(created.get("region"), str) else ""
        _write(project_ref=ref, project_region=region, db_password=password, project_name="Flow")
    _write(status="provisioning", phase="waiting", error=None, detail="Waiting for Supabase to finish the database.")
    project = _wait_until_ready(ref, _refresh(load()))
    user, host, url, port = _connect(ref, password, project, _refresh(load()))
    _write(db_user=user, db_host=host, db_port=port)
    _schema_and_copy(url)
    _write(
        status="live",
        phase="ready",
        error=None,
        detail="This PC keeps the books. Changes copy to Supabase in the background.",
        live_at=datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        mode="cloud",
    )
    from app.database import rebind_engine

    rebind_engine(url)
    publish_device_link()
    logger.info("Cloud database is ready")


def _run(organization_slug: str) -> None:
    global _RUNNING
    try:
        _write(status="provisioning", phase="creating", error=None, detail="Preparing the cloud database.")
        _provision(organization_slug)
    except CloudError as exc:
        _fail(str(exc))
    except Exception as exc:
        logger.error("Cloud database setup failed (%s)", _safe_failure(exc))
        _fail("Flow could not finish the cloud database. Press Try again.")
    finally:
        with _LOCK:
            _RUNNING = False


def start_prepare(organization_slug: str = "") -> dict:
    global _RUNNING
    with _LOCK:
        current = load()
        if current.get("status") == "live" or live_database_url():
            return current
        if current.get("status") == "joining" or current.get("phase") == "join":
            return current
        if _RUNNING:
            return current
        _RUNNING = True
    if organization_slug:
        _write(organization_slug=organization_slug, phase="creating", error=None)
    threading.Thread(target=_run, args=(organization_slug.strip(),), name="cloud-provision", daemon=True).start()
    return load()


def publish_device_link() -> None:
    """Let another signed-in device find this database. The password stays out of the logs."""
    if os.environ.get("PYTEST_CURRENT_TEST"):
        return
    data = load()
    url = live_database_url()
    password = data.get("db_password")
    user = data.get("db_user")
    host = data.get("db_host")
    port = data.get("db_port")
    if not url or not isinstance(password, str) or not password:
        return
    if not isinstance(user, str) or not user or not isinstance(host, str) or not host or not isinstance(port, int):
        return
    engine = create_engine(url, pool_pre_ping=True, connect_args={"connect_timeout": 10})
    try:
        with engine.begin() as conn:
            conn.execute(
                text(
                    """
                    CREATE TABLE IF NOT EXISTS flow_device_link (
                        id integer PRIMARY KEY,
                        db_password text NOT NULL,
                        db_user text NOT NULL,
                        db_host text NOT NULL,
                        db_port integer NOT NULL
                    )
                    """
                )
            )
            conn.execute(
                text(
                    """
                    INSERT INTO flow_device_link (id, db_password, db_user, db_host, db_port)
                    VALUES (1, :password, :db_user, :db_host, :db_port)
                    ON CONFLICT (id) DO UPDATE SET
                        db_password = excluded.db_password,
                        db_user = excluded.db_user,
                        db_host = excluded.db_host,
                        db_port = excluded.db_port
                    """
                ),
                {"password": password, "db_user": user, "db_host": host, "db_port": port},
            )
    except Exception:
        logger.error("Could not share the database with another device")
    finally:
        engine.dispose()


def _query_rows(payload) -> list[dict]:
    if isinstance(payload, list):
        return [row for row in payload if isinstance(row, dict)]
    if isinstance(payload, dict):
        for key in ("rows", "result", "data"):
            rows = payload.get(key)
            if isinstance(rows, list):
                return [row for row in rows if isinstance(row, dict)]
    return []


def _read_device_link(ref: str, token: str) -> dict | None:
    query = "select db_password, db_user, db_host, db_port from public.flow_device_link where id = 1"
    try:
        payload = _api(
            "POST",
            f"/v1/projects/{ref}/database/query",
            token,
            {"query": query, "read_only": True},
        )
    except CloudError:
        payload = _api("POST", f"/v1/projects/{ref}/database/query", token, {"query": query})
    for row in _query_rows(payload):
        if isinstance(row.get("db_password"), str) and row["db_password"]:
            return row
    return None


def _flow_projects(payload) -> list[dict]:
    rows = payload if isinstance(payload, list) else []
    named = [row for row in rows if isinstance(row, dict) and row.get("name") == "Flow"]
    healthy = [row for row in named if row.get("status") == "ACTIVE_HEALTHY"]
    waiting = [
        row
        for row in named
        if row not in healthy and row.get("status") not in {"REMOVED", "INIT_FAILED", "GOING_DOWN"}
    ]
    return healthy + waiting


def _join() -> None:
    data = load()
    if data.get("status") == "live" or live_database_url():
        return
    _write(status="joining", phase="join", error=None, detail="Looking for the Flow database.")
    token = _refresh(load())
    projects = _flow_projects(_api("GET", "/v1/projects", token))
    if not projects:
        raise CloudError(
            "This Supabase account does not have a Flow database yet. On the first computer, press Link Supabase."
        )
    found = None
    chosen = None
    for project in projects:
        ref = project.get("ref") if isinstance(project.get("ref"), str) else project.get("id")
        if not isinstance(ref, str) or not ref:
            continue
        try:
            row = _read_device_link(ref, _refresh(load()))
        except CloudError:
            continue
        if row:
            found = row
            chosen = project
            break
    if not found or not chosen:
        paused = any(project.get("status") in {"INACTIVE", "PAUSING"} for project in projects)
        if paused:
            raise CloudError("The Flow database is paused. Open it in Supabase, then try again.")
        raise CloudError("Open Flow once on the first computer, then connect this device again.")
    ref = chosen.get("ref") if isinstance(chosen.get("ref"), str) else chosen.get("id")
    password = found["db_password"]
    region = chosen.get("region") if isinstance(chosen.get("region"), str) else ""
    _write(
        status="joining",
        phase="join",
        error=None,
        project_ref=ref,
        project_name="Flow",
        project_region=region,
        detail="Connecting to the Flow database.",
    )
    user = found.get("db_user") if isinstance(found.get("db_user"), str) and found.get("db_user") else "postgres"
    host = found.get("db_host") if isinstance(found.get("db_host"), str) else ""
    try:
        port = int(found.get("db_port"))
    except (TypeError, ValueError):
        port = 5432
    url = postgres_url(user, password, host, port) if host else ""
    if not url or not _ping(url):
        user, host, url, port = _connect(ref, password, chosen, _refresh(load()))
    _write(db_user=user, db_host=host, db_port=port, db_password=password)
    _write(
        status="live",
        phase="ready",
        error=None,
        detail="This PC keeps the books. Changes copy to Supabase in the background.",
        live_at=datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        mode="cloud",
    )
    from app.database import rebind_engine

    rebind_engine(url)
    logger.info("Cloud database is ready on this device")


def _run_join() -> None:
    global _RUNNING
    try:
        _join()
    except CloudError as exc:
        _fail(str(exc), phase="join")
    except Exception as exc:
        logger.error("Cloud device connection failed (%s)", _safe_failure(exc))
        _fail("Flow could not connect this device. Press Try again.", phase="join")
    finally:
        with _LOCK:
            _RUNNING = False


def start_join() -> dict:
    global _RUNNING
    with _LOCK:
        current = load()
        if current.get("status") == "live" or live_database_url():
            return current
        if _RUNNING:
            return current
        _RUNNING = True
    threading.Thread(target=_run_join, name="cloud-join", daemon=True).start()
    return load()
