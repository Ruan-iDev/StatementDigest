"""Link a client's own Supabase account, then prepare the cloud database."""

from __future__ import annotations

import base64
import hashlib
import secrets
from datetime import datetime, timezone
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from pydantic import BaseModel, Field

from app.cloud_link_store import load as _load
from app.cloud_link_store import public_view
from app.cloud_link_store import save as _save
from app.config import get_settings

router = APIRouter(tags=["cloud-link"])

_AUTHORIZE = "https://api.supabase.com/v1/oauth/authorize"
_TOKEN = "https://api.supabase.com/v1/oauth/token"


class CloudOrganization(BaseModel):
    slug: str
    name: str


class CloudLinkStatus(BaseModel):
    configured: bool
    mode: str
    status: str
    redirect_uri: str
    approved_at: str | None = None
    phase: str = "link"
    detail: str = ""
    error: str | None = None
    live: bool = False
    needs_organization: bool = False
    organizations: list[CloudOrganization] = []
    pending_changes: int = 0
    held_changes: int = 0
    last_sync_at: str | None = None
    sync_error: str | None = None
    syncing: bool = False
    catchup_done: bool = False


class CloudLinkMode(BaseModel):
    mode: str = Field(pattern="^(local|cloud)$")


class CloudLinkStart(BaseModel):
    authorize_url: str


class CloudPrepare(BaseModel):
    organization_slug: str = ""


class CloudStart(BaseModel):
    purpose: str = "create"


class HeldChoice(BaseModel):
    choice: str = Field(pattern="^(mine|cloud)$")


def _configured() -> bool:
    settings = get_settings()
    return bool(settings.supabase_oauth_client_id.strip() and settings.supabase_oauth_client_secret.strip())


def _status_out(data: dict | None = None) -> CloudLinkStatus:
    settings = get_settings()
    payload = public_view(
        data if data is not None else _load(),
        configured=_configured(),
        redirect_uri=settings.supabase_oauth_redirect_uri,
    )
    from app.services.cloud_sync import sync_public_status

    payload.update(sync_public_status())
    return CloudLinkStatus(**payload)


def _pkce() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(64)
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")
    return verifier, challenge


def _done_url(query: str) -> str:
    origin = get_settings().frontend_origin.rstrip("/")
    return f"{origin}/settings/data?{query}"


def _fail_page(message: str) -> HTMLResponse:
    safe = (
        message.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )
    back = _done_url("cloud=error")
    body = f"""<!doctype html>
<html><head><meta charset="utf-8"><title>Flow</title></head>
<body style="font-family: Segoe UI, sans-serif; margin: 48px; color: #1e293b;">
<p>{safe}</p>
<p><a href="{back}">Back to Flow</a></p>
</body></html>"""
    return HTMLResponse(body, status_code=400)


@router.get("/cloud-link", response_model=CloudLinkStatus)
def cloud_link_status():
    return _status_out()


@router.post("/cloud-link/mode", response_model=CloudLinkStatus)
def cloud_link_mode(body: CloudLinkMode):
    data = _load()
    if body.mode == "local" and data.get("status") == "live":
        raise HTTPException(
            400,
            "The working file stays on this PC. Cloud sync copies changes to Supabase in the background.",
        )
    data["mode"] = body.mode
    _save(data)
    return _status_out(data)


@router.post("/cloud-link/prepare", response_model=CloudLinkStatus)
def cloud_link_prepare(body: CloudPrepare, request: Request):
    if getattr(request.state, "is_guest", False):
        raise HTTPException(400, "Create an account before linking Supabase.")
    if not _configured():
        raise HTTPException(
            400,
            "This copy of Flow does not have the Supabase app connected yet. The account steps above are ready.",
        )
    data = _load()
    token = data.get("token") if isinstance(data.get("token"), dict) else {}
    if not token.get("access_token") and not token.get("refresh_token"):
        raise HTTPException(400, "Link Supabase before Flow can create the database.")
    from app.services.cloud_provision import start_prepare

    return _status_out(start_prepare(body.organization_slug.strip()))


@router.post("/cloud-link/join", response_model=CloudLinkStatus)
def cloud_link_join(request: Request):
    if getattr(request.state, "is_guest", False):
        raise HTTPException(400, "Create an account before connecting this device.")
    if not _configured():
        raise HTTPException(
            400,
            "This copy of Flow does not have the Supabase app connected yet. The account steps above are ready.",
        )
    data = _load()
    token = data.get("token") if isinstance(data.get("token"), dict) else {}
    if not token.get("access_token") and not token.get("refresh_token"):
        raise HTTPException(400, "Sign in to Supabase before connecting this device.")
    from app.services.cloud_provision import start_join

    return _status_out(start_join())


@router.post("/cloud-link/sync", response_model=CloudLinkStatus)
def cloud_link_sync():
    """Push the change list. Log out waits for this. An empty list returns at once."""
    from app.services.cloud_sync import sync_push

    sync_push()
    return _status_out()


@router.post("/cloud-link/reserve", response_model=CloudLinkStatus)
def cloud_link_reserve():
    """Reserve the next quote, invoice, RFQ, and project numbers. Does not copy the books."""
    from app.services.cloud_sync import reserve_now

    reserve_now()
    return _status_out()


@router.post("/cloud-link/held", response_model=CloudLinkStatus)
def cloud_link_held(body: HeldChoice):
    """Keep this PC's copy of a clashing row, or replace it with the cloud copy."""
    from app.services.cloud_sync import resolve_held

    resolve_held(body.choice)
    return _status_out()


@router.post("/cloud-link/start", response_model=CloudLinkStart)
def cloud_link_start(body: CloudStart | None = None):
    settings = get_settings()
    if not _configured():
        raise HTTPException(
            400,
            "This copy of Flow does not have the Supabase app connected yet. The account steps above are ready.",
        )
    purpose = "join" if body and body.purpose == "join" else "create"
    data = _load()
    if purpose == "join" and data.get("status") == "live":
        raise HTTPException(400, "This computer is already using the Supabase books.")
    verifier, challenge = _pkce()
    state = secrets.token_urlsafe(24)
    data["mode"] = "cloud"
    data["oauth_purpose"] = purpose
    data["oauth_state"] = state
    data["oauth_verifier"] = verifier
    _save(data)
    query = urlencode(
        {
            "response_type": "code",
            "client_id": settings.supabase_oauth_client_id.strip(),
            "redirect_uri": settings.supabase_oauth_redirect_uri,
            "state": state,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
        }
    )
    return CloudLinkStart(authorize_url=f"{_AUTHORIZE}?{query}")


@router.get("/cloud-link/callback")
def cloud_link_callback(code: str = "", state: str = "", error: str = "", error_description: str = ""):
    if error:
        return _fail_page(error_description or "Supabase did not approve Flow.")
    if not code or not state:
        return _fail_page("Supabase did not return an approval code.")
    settings = get_settings()
    if not _configured():
        return _fail_page("This copy of Flow does not have the Supabase app connected yet.")
    data = _load()
    expected = data.get("oauth_state")
    verifier = data.get("oauth_verifier")
    if (
        not isinstance(expected, str)
        or not isinstance(verifier, str)
        or len(expected) != len(state)
        or not secrets.compare_digest(expected, state)
    ):
        return _fail_page("This approval did not match the Link Supabase button on this PC. Press Link Supabase again.")
    basic = base64.b64encode(
        f"{settings.supabase_oauth_client_id.strip()}:{settings.supabase_oauth_client_secret.strip()}".encode("utf-8")
    ).decode("ascii")
    try:
        response = httpx.post(
            _TOKEN,
            headers={
                "Authorization": f"Basic {basic}",
                "Accept": "application/json",
                "Content-Type": "application/x-www-form-urlencoded",
            },
            data={
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": settings.supabase_oauth_redirect_uri,
                "code_verifier": verifier,
            },
            timeout=30,
        )
    except httpx.HTTPError:
        return _fail_page("Flow could not reach Supabase to finish the approval.")
    if response.status_code >= 400:
        return _fail_page("Supabase did not accept the approval. Press Link Supabase again.")
    payload = response.json()
    access = payload.get("access_token")
    refresh = payload.get("refresh_token")
    if not isinstance(access, str) or not access:
        return _fail_page("Supabase did not return a usable approval.")
    expires_in = payload.get("expires_in")
    expires_at = None
    if isinstance(expires_in, int | float):
        expires_at = datetime.now(timezone.utc).timestamp() + float(expires_in)
    purpose = data.get("oauth_purpose") if data.get("oauth_purpose") in ("create", "join") else "create"
    data["mode"] = "cloud"
    data["approved_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    data["token"] = {"access_token": access, "refresh_token": refresh if isinstance(refresh, str) else "", "expires_at": expires_at}
    data.pop("oauth_state", None)
    data.pop("oauth_verifier", None)
    data.pop("oauth_purpose", None)
    if purpose == "join":
        data["status"] = "joining"
        data["phase"] = "join"
        data["error"] = None
        data["detail"] = "Looking for the Flow database on this Supabase account."
        _save(data)
        return RedirectResponse(_done_url("cloud=join"), status_code=303)
    data["status"] = "approved"
    data["phase"] = "link"
    data["error"] = None
    _save(data)
    return RedirectResponse(_done_url("cloud=approved"), status_code=303)
