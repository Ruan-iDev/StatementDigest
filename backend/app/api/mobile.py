"""Phone link requests. The computer approves the device. The database key stays on the computer."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel

from app.api.auth import get_current_user
from app.deps import get_active_profile
from app.mobile_link import (
    MobileLinkError,
    approve,
    decline,
    list_devices,
    list_pending,
    request_link,
    request_status,
    unlink_device,
)
from app.mobile_session import close_session, session_is_open
from app.models import AppUser, UserProfile

router = APIRouter(prefix="/mobile", tags=["mobile"])


class LinkAsk(BaseModel):
    device_id: str = ""
    device_name: str = "Phone"
    notify: bool = True


class LinkOut(BaseModel):
    id: str = ""
    status: str
    device_name: str = ""
    username: str = ""


class LinkedDevice(BaseModel):
    id: str
    name: str = ""
    username: str = ""
    approved_at: str = ""


class MobileSessionOut(BaseModel):
    open: bool
    project_ref: str = ""


def _bearer(request: Request) -> str:
    header = request.headers.get("authorization") or ""
    if header.lower().startswith("bearer "):
        return header.split(" ", 1)[1].strip()
    return ""


def _reject_guest(request: Request) -> None:
    if getattr(request.state, "is_guest", False):
        raise HTTPException(400, "Create an account before linking this phone.")


def _reject_phone(request: Request) -> None:
    if request.headers.get("x-flow-device") == "mobile":
        raise HTTPException(403, "Approve this phone from the Flow app on the computer.")


@router.post("/link/request", response_model=LinkOut)
def mobile_link_request(
    body: LinkAsk,
    request: Request,
    user: AppUser = Depends(get_current_user),
):
    _reject_guest(request)
    try:
        row = request_link(
            _bearer(request),
            user.username,
            body.device_id,
            body.device_name,
            notify=body.notify,
        )
    except MobileLinkError as exc:
        raise HTTPException(400, str(exc)) from exc
    return LinkOut(**row)


@router.get("/link/requests/{request_id}", response_model=LinkOut)
def mobile_link_status(
    request_id: str,
    request: Request,
    user: AppUser = Depends(get_current_user),
):
    _reject_guest(request)
    try:
        row = request_status(request_id, _bearer(request))
    except MobileLinkError as exc:
        raise HTTPException(404, str(exc)) from exc
    return LinkOut(**row)


@router.get("/link/devices", response_model=list[LinkedDevice])
def mobile_link_devices(
    request: Request,
    user: AppUser = Depends(get_current_user),
):
    _reject_guest(request)
    _reject_phone(request)
    return [LinkedDevice(**row) for row in list_devices()]


@router.post("/link/devices/{device_id}/unlink", response_model=LinkedDevice)
def mobile_link_unlink(
    device_id: str,
    request: Request,
    user: AppUser = Depends(get_current_user),
):
    _reject_guest(request)
    _reject_phone(request)
    try:
        row = unlink_device(device_id)
    except MobileLinkError as exc:
        raise HTTPException(400, str(exc)) from exc
    return LinkedDevice(**row)


@router.get("/link/pending", response_model=list[LinkOut])
def mobile_link_pending(
    request: Request,
    user: AppUser = Depends(get_current_user),
):
    _reject_guest(request)
    _reject_phone(request)
    return [LinkOut(**row) for row in list_pending()]


@router.post("/link/requests/{request_id}/approve", response_model=LinkOut)
def mobile_link_approve(
    request_id: str,
    request: Request,
    user: AppUser = Depends(get_current_user),
):
    _reject_guest(request)
    _reject_phone(request)
    try:
        row = approve(request_id, _bearer(request))
    except MobileLinkError as exc:
        raise HTTPException(400, str(exc)) from exc
    return LinkOut(**row)


@router.post("/link/requests/{request_id}/decline", response_model=LinkOut)
def mobile_link_decline(
    request_id: str,
    request: Request,
    user: AppUser = Depends(get_current_user),
):
    _reject_guest(request)
    _reject_phone(request)
    try:
        row = decline(request_id, _bearer(request))
    except MobileLinkError as exc:
        raise HTTPException(400, str(exc)) from exc
    return LinkOut(**row)


@router.get("/session", response_model=MobileSessionOut)
def mobile_session_status(request: Request):
    return MobileSessionOut(open=session_is_open(_bearer(request)))


@router.delete("/session", response_model=MobileSessionOut)
def mobile_session_close(request: Request):
    close_session(_bearer(request))
    return MobileSessionOut(open=False)


class HostPublishIn(BaseModel):
    code: str = ""
    business_name: str = ""


class HostPublishOut(BaseModel):
    business_code: str
    business_name: str


@router.post("/host/publish", response_model=HostPublishOut)
def publish_to_phone_site(
    body: HostPublishIn,
    request: Request,
    user: AppUser = Depends(get_current_user),
):
    """Send this computer's database to the public phone site. The phone never sees it."""
    import httpx

    from app.cloud_link_store import live_database_url
    from app.config import get_settings

    _reject_guest(request)
    _reject_phone(request)
    database_url = live_database_url()
    if not database_url:
        raise HTTPException(400, "Link Supabase on this computer first.")
    site = get_settings().phone_site.rstrip("/")
    try:
        response = httpx.post(
            f"{site}/api/hosted/pair/complete",
            json={
                "code": body.code,
                "business_name": body.business_name,
                "database_url": database_url,
            },
            timeout=30,
        )
    except httpx.HTTPError as exc:
        raise HTTPException(502, "The phone site could not be reached.") from exc
    if response.status_code >= 400:
        detail = "The phone site did not accept this computer."
        try:
            payload = response.json()
            if isinstance(payload.get("detail"), str) and payload["detail"]:
                detail = payload["detail"]
        except Exception:
            detail = "The phone site did not accept this computer."
        raise HTTPException(response.status_code, detail)
    payload = response.json()
    return HostPublishOut(
        business_code=str(payload.get("business_code") or ""),
        business_name=str(payload.get("business_name") or ""),
    )


class HostInviteIn(BaseModel):
    business_name: str = ""


class HostInviteOut(BaseModel):
    business_code: str
    business_name: str
    scan_url: str
    watch: str


class HostWatchOut(BaseModel):
    opened: bool = False
    expired: bool = False
    business_code: str = ""
    business_name: str = ""


@router.post("/host/invite", response_model=HostInviteOut)
def invite_phone(
    body: HostInviteIn,
    request: Request,
    user: AppUser = Depends(get_current_user),
    profile: UserProfile = Depends(get_active_profile),
):
    """Publish this computer and return the address the phone scans. The database stays off the phone."""
    import httpx
    from urllib.parse import quote

    from app.cloud_link_store import live_database_url
    from app.config import get_settings

    _reject_guest(request)
    _reject_phone(request)
    database_url = live_database_url()
    if not database_url:
        raise HTTPException(400, "Link Supabase on this computer first.")
    name = " ".join((body.business_name or profile.business_name or profile.full_name or profile.name or "").split())
    if not name:
        raise HTTPException(400, "Enter the business name.")
    site = get_settings().phone_site.rstrip("/")
    try:
        response = httpx.post(
            f"{site}/api/hosted/invite",
            json={"business_name": name, "database_url": database_url},
            timeout=30,
        )
    except httpx.HTTPError as exc:
        raise HTTPException(502, "The phone site could not be reached.") from exc
    if response.status_code == 404:
        raise HTTPException(502, "The phone site is not ready for a scan yet.")
    if response.status_code >= 400:
        detail = "The phone site did not accept this computer."
        try:
            payload = response.json()
            if isinstance(payload.get("detail"), str) and payload["detail"]:
                detail = payload["detail"]
        except Exception:
            detail = "The phone site did not accept this computer."
        raise HTTPException(response.status_code, detail)
    payload = response.json()
    code = str(payload.get("business_code") or "")
    watch = str(payload.get("watch") or "")
    if not code or not watch:
        raise HTTPException(502, "The phone site did not return a business code.")
    return HostInviteOut(
        business_code=code,
        business_name=str(payload.get("business_name") or name),
        watch=watch,
        scan_url=f"{site}/m/?business={quote(code)}&watch={quote(watch)}",
    )


@router.get("/host/invite/{watch_id}", response_model=HostWatchOut)
def invite_phone_status(
    watch_id: str,
    request: Request,
    _user: AppUser = Depends(get_current_user),
):
    """Ask the phone site whether this scan has been opened. The database password stays there."""
    import httpx
    from urllib.parse import quote

    from app.config import get_settings

    _reject_guest(request)
    _reject_phone(request)
    site = get_settings().phone_site.rstrip("/")
    try:
        response = httpx.get(f"{site}/api/hosted/invite/{quote(watch_id)}", timeout=15)
    except httpx.HTTPError as exc:
        raise HTTPException(502, "The phone site could not be reached.") from exc
    if response.status_code == 404:
        return HostWatchOut(expired=True)
    if response.status_code >= 400:
        raise HTTPException(502, "The phone site did not answer the link.")
    payload = response.json()
    return HostWatchOut(
        opened=bool(payload.get("opened")),
        expired=bool(payload.get("expired")),
        business_code=str(payload.get("business_code") or ""),
        business_name=str(payload.get("business_name") or ""),
    )
