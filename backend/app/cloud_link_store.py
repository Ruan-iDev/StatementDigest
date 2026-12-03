"""On-device Supabase link file. Tokens and the database password stay here."""

from __future__ import annotations

import json
import os
import sys
from urllib.parse import quote_plus

from app.config import DATA_DIR, ensure_data_dirs

_STATUSES = {"idle", "approved", "provisioning", "joining", "live", "error"}


def path():
    return DATA_DIR / "cloud-link.json"


def load() -> dict:
    file = path()
    if not file.is_file():
        return {"mode": "local", "status": "idle"}
    try:
        data = json.loads(file.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {"mode": "local", "status": "idle"}
    if not isinstance(data, dict):
        return {"mode": "local", "status": "idle"}
    return data


def save(data: dict) -> None:
    ensure_data_dirs()
    file = path()
    temp = file.with_suffix(".json.tmp")
    temp.write_text(json.dumps(data, indent=2), encoding="utf-8")
    temp.replace(file)


def device_id() -> str:
    """Stable id for this PC. Stored beside the cloud link, never logged."""
    data = load()
    current = data.get("device_id")
    if isinstance(current, str) and len(current) >= 8:
        return current
    import uuid

    current = str(uuid.uuid4())
    data["device_id"] = current
    save(data)
    return current


def postgres_url(user: str, password: str, host: str, port: int) -> str:
    return (
        f"postgresql+psycopg://{quote_plus(user)}:{quote_plus(password)}"
        f"@{host}:{port}/postgres?sslmode=require"
    )


def _host_resolves(host: str) -> bool:
    import socket

    try:
        socket.getaddrinfo(host, None)
    except OSError:
        return False
    return True


def connection_parts(data: dict) -> tuple[str, str, str, int] | None:
    """User, password, host, and port for a live database.

    The direct Supabase address is often IPv6 only. When this computer cannot
    resolve it, use the IPv4 pooler in the same region. The password is unchanged.
    """
    if data.get("status") != "live":
        return None
    ref = data.get("project_ref")
    password = data.get("db_password")
    host = data.get("db_host")
    user = data.get("db_user")
    port = data.get("db_port")
    region = data.get("project_region")
    if not isinstance(ref, str) or not ref:
        return None
    if not isinstance(password, str) or not password:
        return None
    if not isinstance(host, str) or not host:
        return None
    if not isinstance(user, str) or not user:
        return None
    if not isinstance(port, int):
        return None
    if (
        host == f"db.{ref}.supabase.co"
        and isinstance(region, str)
        and region
        and not _host_resolves(host)
    ):
        user = f"postgres.{ref}"
        host = f"aws-0-{region}.pooler.supabase.com"
    return user, password, host, port


def live_database_url() -> str | None:
    """Postgres URL after a finished setup. Tests keep using SQLite."""
    if os.environ.get("PYTEST_CURRENT_TEST") or "pytest" in sys.modules:
        return None
    parts = connection_parts(load())
    if parts is None:
        return None
    user, password, host, port = parts
    return postgres_url(user, password, host, port)


def public_view(data: dict, *, configured: bool, redirect_uri: str) -> dict:
    """Fields the UI may see. The token and database password stay out."""
    mode = data.get("mode") if data.get("mode") in ("local", "cloud") else "local"
    status = data.get("status") if data.get("status") in _STATUSES else "idle"
    approved = data.get("approved_at") if isinstance(data.get("approved_at"), str) else None
    phase = data.get("phase") if isinstance(data.get("phase"), str) and data.get("phase") else "link"
    detail = data.get("detail") if isinstance(data.get("detail"), str) else ""
    error = data.get("error") if isinstance(data.get("error"), str) and data.get("error") else None
    orgs = []
    raw_orgs = data.get("organizations")
    if isinstance(raw_orgs, list):
        for row in raw_orgs:
            if not isinstance(row, dict):
                continue
            slug = row.get("slug")
            name = row.get("name")
            if isinstance(slug, str) and slug:
                orgs.append({"slug": slug, "name": name if isinstance(name, str) and name else slug})
    chosen = data.get("organization_slug")
    needs_organization = phase == "choose-organization" and len(orgs) > 1 and not (
        isinstance(chosen, str) and chosen
    )
    return {
        "configured": configured,
        "mode": mode,
        "status": status,
        "redirect_uri": redirect_uri,
        "approved_at": approved,
        "phase": phase,
        "detail": detail,
        "error": error,
        "live": status == "live",
        "needs_organization": needs_organization,
        "organizations": orgs,
    }
