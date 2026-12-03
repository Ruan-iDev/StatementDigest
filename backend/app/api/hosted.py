"""Public phone site. A code from the phone lets that client's computer hand over its database."""

from __future__ import annotations

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel

from app.hosted_tenants import (
    HostedLinkError,
    complete_pair,
    login_tenant,
    pair_status,
    publish_invite,
    start_pair,
)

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


def _fail(exc: HostedLinkError) -> None:
    raise HTTPException(exc.status, exc.message) from exc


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


@router.post("/invite", response_model=CompleteOut)
def hosted_invite(body: InviteIn):
    """The computer starts the link. The phone receives only the business code."""
    try:
        row = publish_invite(body.business_name, body.database_url)
    except HostedLinkError as exc:
        _fail(exc)
    return CompleteOut(business_code=row["business_code"], business_name=row["business_name"])


@router.post("/login", response_model=HostedLoginOut)
def hosted_login(
    body: HostedLoginIn,
    user_agent: str | None = Header(None, alias="User-Agent"),
):
    try:
        row = login_tenant(body.business_code, body.username, body.password, user_agent)
    except HostedLinkError as exc:
        _fail(exc)
    return HostedLoginOut(**row)
