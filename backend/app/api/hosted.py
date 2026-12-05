"""Public phone site. A code from the phone lets that client's computer hand over its database."""

from __future__ import annotations

from fastapi import APIRouter, Header, HTTPException, Request, Response
from pydantic import BaseModel

from app.hosted_tenants import (
    HostedLinkError,
    complete_pair,
    invite_watch_status,
    login_tenant,
    mark_business_opened,
    note_phone_opened,
    pair_status,
    phone_session,
    public_business,
    publish_invite,
    start_pair,
)

# The phone keeps these cookies so the next visit knows the business and the sign-in.
PHONE_COOKIE = "flow_phone_business"
PHONE_SESSION_COOKIE = "flow_phone_session"
PHONE_COOKIE_MAX_AGE = 60 * 60 * 24 * 400
PHONE_SESSION_MAX_AGE = 60 * 60 * 24 * 30

router = APIRouter(prefix="/hosted", tags=["hosted"])


class PairOut(BaseModel):
    id: str
    code: str = ""
    expires_at: str = ""
    status: str = "waiting"
    business_code: str = ""
    business_name: str = ""


class CompleteIn(BaseModel):
    code: str = ""
    business_name: str = ""
    database_url: str = ""


class InviteIn(BaseModel):
    business_name: str = ""
    database_url: str = ""


class CompleteOut(BaseModel):
    business_code: str
    business_name: str


class InviteOut(BaseModel):
    business_code: str
    business_name: str
    watch: str


class WatchIn(BaseModel):
    watch: str = ""


class WatchOut(BaseModel):
    opened: bool = False
    expired: bool = False
    business_code: str = ""
    business_name: str = ""


class HostedLoginIn(BaseModel):
    business_code: str = ""
    username: str = ""
    password: str = ""


class HostedLoginOut(BaseModel):
    token: str
    username: str
    user_id: int
    business_code: str
    business_name: str = ""
    message: str = "Logged in."
    is_guest: bool = False


class DeviceIn(BaseModel):
    business_code: str = ""


class DeviceOut(BaseModel):
    business_code: str = ""
    business_name: str = ""


class SessionOut(BaseModel):
    token: str = ""
    username: str = ""
    business_code: str = ""
    business_name: str = ""


def _fail(exc: HostedLinkError) -> None:
    raise HTTPException(exc.status, exc.message) from exc


def cookie_secure(request: Request) -> bool:
    forwarded = (request.headers.get("x-forwarded-proto") or "").split(",")[0].strip().lower()
    if forwarded:
        return forwarded == "https"
    return request.url.scheme == "https"


def remember_phone_cookie(response: Response, request: Request, business_code: str) -> None:
    response.set_cookie(
        key=PHONE_COOKIE,
        value=business_code,
        max_age=PHONE_COOKIE_MAX_AGE,
        path="/",
        secure=cookie_secure(request),
        httponly=True,
        samesite="lax",
    )


def remember_session_cookie(response: Response, request: Request, token: str) -> None:
    response.set_cookie(
        key=PHONE_SESSION_COOKIE,
        value=token,
        max_age=PHONE_SESSION_MAX_AGE,
        path="/",
        secure=cookie_secure(request),
        httponly=True,
        samesite="lax",
    )


def clear_phone_session_cookie(response: Response, request: Request) -> None:
    response.delete_cookie(
        PHONE_SESSION_COOKIE,
        path="/",
        secure=cookie_secure(request),
        samesite="lax",
    )


def request_token(request: Request) -> str:
    header = request.headers.get("authorization") or ""
    if header.lower().startswith("bearer "):
        token = header.split(" ", 1)[1].strip()
        if token:
            return token
    return (request.cookies.get(PHONE_SESSION_COOKIE) or "").strip()


def attach_phone_memory(request: Request, response: Response) -> None:
    """A scanned link sets the cookie and lets the computer close its code."""
    row = public_business(request.query_params.get("business") or "")
    if row is None:
        return
    remember_phone_cookie(response, request, row["business_code"])
    mark_business_opened(row["business_code"])


@router.post("/pair", response_model=PairOut)
def hosted_pair_start():
    try:
        row = start_pair()
    except HostedLinkError as exc:
        _fail(exc)
    return PairOut(id=row["id"], code=row["code"], expires_at=row["expires_at"], status="waiting")


@router.get("/pair/{pair_id}", response_model=PairOut)
def hosted_pair_status(pair_id: str):
    try:
        row = pair_status(pair_id)
    except HostedLinkError as exc:
        _fail(exc)
    return PairOut(
        id=row["id"],
        status=row["status"],
        business_code=row["business_code"],
        business_name=row["business_name"],
    )


@router.post("/pair/complete", response_model=CompleteOut)
def hosted_pair_complete(body: CompleteIn):
    try:
        row = complete_pair(body.code, body.business_name, body.database_url)
    except HostedLinkError as exc:
        _fail(exc)
    return CompleteOut(business_code=row["business_code"], business_name=row["business_name"])


@router.post("/invite", response_model=InviteOut)
def hosted_invite(body: InviteIn):
    """The computer starts the link. The phone receives only the business code."""
    try:
        row = publish_invite(body.business_name, body.database_url)
    except HostedLinkError as exc:
        _fail(exc)
    return InviteOut(
        business_code=row["business_code"],
        business_name=row["business_name"],
        watch=row["watch"],
    )


@router.post("/invite/opened", response_model=WatchOut)
def hosted_invite_opened(body: WatchIn, request: Request, response: Response):
    """The phone stored the business code. The computer is polling this watch."""
    try:
        row = note_phone_opened(body.watch)
    except HostedLinkError as exc:
        _fail(exc)
    if row.get("business_code"):
        remember_phone_cookie(response, request, row["business_code"])
    return WatchOut(**row)


@router.get("/invite/{watch_id}", response_model=WatchOut)
def hosted_invite_status(watch_id: str):
    try:
        row = invite_watch_status(watch_id)
    except HostedLinkError as exc:
        _fail(exc)
    return WatchOut(**row)


@router.get("/device", response_model=DeviceOut)
def hosted_device(request: Request):
    """The phone asks which business this browser already linked."""
    row = public_business(request.cookies.get(PHONE_COOKIE) or "")
    if row is None:
        return DeviceOut()
    return DeviceOut(**row)


@router.post("/device", response_model=DeviceOut)
def hosted_device_save(body: DeviceIn, request: Request, response: Response):
    """Save the business on this phone. An unknown code does not replace a saved one."""
    row = public_business(body.business_code)
    if row is None:
        raise HTTPException(404, "That business code is not linked.")
    remember_phone_cookie(response, request, row["business_code"])
    mark_business_opened(row["business_code"])
    return DeviceOut(**row)


@router.get("/session", response_model=SessionOut)
def hosted_session(request: Request):
    """The phone asks for the sign-in this browser already kept."""
    row = phone_session(request.cookies.get(PHONE_SESSION_COOKIE) or "")
    if row is None:
        return SessionOut()
    return SessionOut(**row)


@router.post("/announce")
def hosted_announce(request: Request):
    """A signed-in phone tells the computer it can close the scan."""
    row = phone_session(request_token(request))
    if row is not None:
        mark_business_opened(row["business_code"])
    return {"ok": True}


@router.post("/login", response_model=HostedLoginOut)
def hosted_login(
    body: HostedLoginIn,
    request: Request,
    response: Response,
    user_agent: str | None = Header(None, alias="User-Agent"),
):
    try:
        row = login_tenant(body.business_code, body.username, body.password, user_agent)
    except HostedLinkError as exc:
        _fail(exc)
    remember_phone_cookie(response, request, row["business_code"])
    remember_session_cookie(response, request, row["token"])
    return HostedLoginOut(**row)
