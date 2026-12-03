"""A phone asks this computer for permission to open the linked database.

The database password stays in the computer's cloud-link file. A phone never receives it.
"""

from __future__ import annotations

import json
import re
import secrets
import threading
import time
from datetime import datetime, timezone

from app.config import DATA_DIR, ensure_data_dirs
from app.mobile_session import MobileSessionError, open_from_computer

_TTL_SECONDS = 30 * 60
_ID = re.compile(r"^[A-Za-z0-9_-]{8,80}$")
_LOCK = threading.Lock()
_PENDING: dict[str, dict] = {}
_OPEN_TOKENS: dict[str, set[str]] = {}


class MobileLinkError(Exception):
    """A message that is safe to show on the phone or the computer."""


def reset_for_tests() -> None:
    with _LOCK:
        _PENDING.clear()
        _OPEN_TOKENS.clear()


def approvals_path():
    return DATA_DIR / "mobile-devices.json"


def request_link(
    token: str,
    username: str,
    device_id: str,
    device_name: str,
    *,
    notify: bool = True,
    opener=None,
) -> dict:
    """Ask the computer to approve this phone, or open the books if it already has."""
    if not token:
        raise MobileLinkError("Sign in to Flow before linking this phone.")
    device_id = _clean_id(device_id)
    device_name = _clean_name(device_name)
    username = username.strip()
    if not username:
        raise MobileLinkError("Sign in to Flow before linking this phone.")
    open_books = opener or open_from_computer
    if _is_approved(device_id, username):
        _open(open_books, token)
        _note_open(device_id, token)
        return _public(device_id, "approved", _approved_name(device_id, username) or device_name, username)
    if not notify:
        return _public("", "new", device_name, username)
    now = time.time()
    with _LOCK:
        _drop_expired(now)
        for row in _PENDING.values():
            if row["device_id"] == device_id and row["status"] == "pending":
                row["token"] = token
                row["device_name"] = device_name
                row["username"] = username
                row["created"] = now
                return _public(row["id"], "pending", device_name, username)
        request_id = secrets.token_urlsafe(18)
        _PENDING[request_id] = {
            "id": request_id,
            "device_id": device_id,
            "device_name": device_name,
            "username": username,
            "token": token,
            "status": "pending",
            "created": now,
        }
    return _public(request_id, "pending", device_name, username)


def list_pending() -> list[dict]:
    now = time.time()
    with _LOCK:
        _drop_expired(now)
        rows = [row for row in _PENDING.values() if row["status"] == "pending"]
    rows.sort(key=lambda row: row["created"])
    return [_public(row["id"], "pending", row["device_name"], row["username"]) for row in rows]


def request_status(request_id: str, token: str) -> dict:
    row = _own(request_id, token)
    if row is None:
        raise MobileLinkError("This link request has expired. Ask the computer again.")
    return _public(row["id"], row["status"], row["device_name"], row["username"])


def approve(request_id: str, caller_token: str, *, opener=None) -> dict:
    row = _for_computer(request_id, caller_token)
    open_books = opener or open_from_computer
    _open(open_books, row["token"])
    _remember(row)
    _note_open(row["device_id"], row["token"])
    with _LOCK:
        current = _PENDING.get(request_id)
        if current is not None:
            current["status"] = "approved"
    return _public(row["id"], "approved", row["device_name"], row["username"])


def list_devices() -> list[dict]:
    """Phones this computer has approved. No database password is included."""
    rows = []
    for row in _load_approvals():
        device_id = row.get("id")
        name = row.get("name")
        if not isinstance(device_id, str) or not isinstance(name, str) or not name.strip():
            continue
        username = row.get("username") if isinstance(row.get("username"), str) else ""
        approved_at = row.get("approved_at") if isinstance(row.get("approved_at"), str) else ""
        rows.append(
            {
                "id": device_id,
                "name": name.strip(),
                "username": username,
                "approved_at": approved_at,
            }
        )
    rows.sort(key=lambda item: item["name"].lower())
    return rows


def unlink_device(device_id: str) -> dict:
    """Drop a phone. An open session on that phone is closed."""
    from app.mobile_session import close_session

    device_id = _clean_id(device_id)
    current = _load_approvals()
    if not any(row.get("id") == device_id for row in current):
        raise MobileLinkError("That device is not linked.")
    _write_approvals([row for row in current if row.get("id") != device_id])
    with _LOCK:
        tokens = list(_OPEN_TOKENS.pop(device_id, set()))
        stale = [key for key, row in _PENDING.items() if row.get("device_id") == device_id]
        for key in stale:
            _PENDING.pop(key, None)
    for token in tokens:
        close_session(token)
    return {"id": device_id, "name": "", "username": "", "approved_at": ""}


def decline(request_id: str, caller_token: str) -> dict:
    row = _for_computer(request_id, caller_token)
    with _LOCK:
        current = _PENDING.get(request_id)
        if current is not None:
            current["status"] = "declined"
    return _public(row["id"], "declined", row["device_name"], row["username"])


def _open(opener, token: str) -> None:
    try:
        opener(token)
    except MobileSessionError as exc:
        raise MobileLinkError(str(exc)) from exc


def _for_computer(request_id: str, caller_token: str) -> dict:
    if not caller_token:
        raise MobileLinkError("Approve this phone from the Flow app on the computer.")
    with _LOCK:
        _drop_expired(time.time())
        row = _PENDING.get(request_id)
        if row is None or row["status"] != "pending":
            raise MobileLinkError("This link request has expired.")
        return dict(row)


def _own(request_id: str, token: str) -> dict | None:
    with _LOCK:
        _drop_expired(time.time())
        row = _PENDING.get(request_id)
        if row is None or row["token"] != token:
            return None
        return dict(row)


def _drop_expired(now: float) -> None:
    stale = [key for key, row in _PENDING.items() if now - row["created"] > _TTL_SECONDS]
    for key in stale:
        _PENDING.pop(key, None)


def _public(request_id: str, status: str, device_name: str, username: str) -> dict:
    return {
        "id": request_id,
        "status": status,
        "device_name": device_name,
        "username": username,
    }


def _clean_id(device_id: str) -> str:
    device_id = device_id.strip()
    if not _ID.match(device_id):
        raise MobileLinkError("This phone could not be identified. Reload the page and ask again.")
    return device_id


def _clean_name(device_name: str) -> str:
    name = " ".join(device_name.split())
    if not name:
        return "Phone"
    return name[:40]


def _load_approvals() -> list[dict]:
    file = approvals_path()
    if not file.is_file():
        return []
    try:
        data = json.loads(file.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []
    rows = data.get("devices") if isinstance(data, dict) else None
    if not isinstance(rows, list):
        return []
    return [row for row in rows if isinstance(row, dict)]


def _is_approved(device_id: str, username: str) -> bool:
    return any(row.get("id") == device_id and row.get("username") == username for row in _load_approvals())


def _approved_name(device_id: str, username: str) -> str:
    for row in _load_approvals():
        if row.get("id") == device_id and row.get("username") == username:
            name = row.get("name")
            if isinstance(name, str) and name.strip():
                return name.strip()
    return ""


def _note_open(device_id: str, token: str) -> None:
    with _LOCK:
        _OPEN_TOKENS.setdefault(device_id, set()).add(token)


def _remember(row: dict) -> None:
    devices = [
        item
        for item in _load_approvals()
        if not (item.get("id") == row["device_id"] and item.get("username") == row["username"])
    ]
    devices.append(
        {
            "id": row["device_id"],
            "name": row["device_name"],
            "username": row["username"],
            "approved_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        }
    )
    _write_approvals(devices)


def _write_approvals(devices: list[dict]) -> None:
    ensure_data_dirs()
    file = approvals_path()
    temp = file.with_suffix(".json.tmp")
    temp.write_text(json.dumps({"devices": devices}, indent=2), encoding="utf-8")
    temp.replace(file)
