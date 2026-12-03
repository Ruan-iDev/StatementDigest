"""Fingerprint or face sign-in for the phone. The password is never stored."""

from __future__ import annotations

import json
import time
from dataclasses import dataclass
from datetime import datetime

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session
from urllib.parse import urlsplit
from webauthn import (
    generate_authentication_options,
    generate_registration_options,
    verify_authentication_response,
    verify_registration_response,
)
from webauthn.helpers import base64url_to_bytes, bytes_to_base64url, options_to_json
from webauthn.helpers.exceptions import WebAuthnException
from webauthn.helpers.structs import (
    AuthenticatorAttachment,
    AuthenticatorSelectionCriteria,
    PublicKeyCredentialDescriptor,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

from app.api.auth import AuthTokenOut, _bearer_token, _create_session
from app.database import SessionLocal
from app.guest_sessions import is_guest_token
from app.models import AppUser, AuthSession, WebAuthnCredential
from app.security import hash_token

router = APIRouter(prefix="/auth/webauthn", tags=["auth"])

_TTL_SECONDS = 300
_PENDING: dict[str, "Pending"] = {}


class BiometricRejected(Exception):
    """This phone's saved sign-in is gone. The browser should forget it."""


@dataclass
class Pending:
    challenge: bytes
    rp_id: str
    origin: str
    user_id: int
    expires: float


class OriginIn(BaseModel):
    origin: str


class LoginOptionsIn(BaseModel):
    origin: str
    username: str


class CredentialIn(BaseModel):
    credential: dict


def reset_for_tests() -> None:
    _PENDING.clear()


def page_origin(origin: str) -> tuple[str, str]:
    parsed = urlsplit((origin or "").strip())
    host = parsed.hostname or ""
    if parsed.scheme not in ("http", "https") or not host:
        raise ValueError("This page cannot use biometrics")
    if host == "127.0.0.1":
        raise ValueError("Open Flow at localhost to use biometrics")
    if parsed.scheme == "http" and host != "localhost":
        raise ValueError("Biometrics need a secure page")
    return host, f"{parsed.scheme}://{parsed.netloc}"


def _local_db() -> Session:
    return SessionLocal()


def get_local_db():
    db = _local_db()
    try:
        yield db
    finally:
        db.close()


def _local_user(db: Session, authorization: str | None) -> AppUser:
    token = _bearer_token(authorization)
    if not token or is_guest_token(token):
        raise HTTPException(401, "Sign in with your password first")
    now_hash = hash_token(token)
    sess = (
        db.query(AuthSession)
        .filter(
            AuthSession.token_hash == now_hash,
            AuthSession.revoked.is_(False),
            AuthSession.expires_at > datetime.utcnow(),
        )
        .first()
    )
    user = db.get(AppUser, sess.user_id) if sess else None
    if user is None:
        raise HTTPException(401, "Sign in with your password first")
    return user


def _remember(challenge: bytes, rp_id: str, origin: str, user_id: int) -> None:
    _PENDING[bytes_to_base64url(challenge)] = Pending(
        challenge=challenge,
        rp_id=rp_id,
        origin=origin,
        user_id=user_id,
        expires=time.time() + _TTL_SECONDS,
    )


def _challenge_key(credential: dict) -> str:
    response = credential.get("response") if isinstance(credential, dict) else None
    raw = response.get("clientDataJSON") if isinstance(response, dict) else None
    if not isinstance(raw, str) or not raw:
        raise ValueError("That sign-in expired. Try again.")
    try:
        data = json.loads(base64url_to_bytes(raw))
    except Exception as exc:
        raise ValueError("That sign-in expired. Try again.") from exc
    challenge = data.get("challenge") if isinstance(data, dict) else None
    if not isinstance(challenge, str) or not challenge:
        raise ValueError("That sign-in expired. Try again.")
    return challenge


def _take(credential: dict) -> Pending:
    key = _challenge_key(credential)
    pending = _PENDING.pop(key, None)
    if pending is None or pending.expires < time.time():
        raise ValueError("That sign-in expired. Try again.")
    return pending


def registration_options(db: Session, user: AppUser, origin: str) -> dict:
    rp_id, clean_origin = page_origin(origin)
    existing = db.query(WebAuthnCredential).filter(WebAuthnCredential.user_id == user.id).all()
    options = generate_registration_options(
        rp_id=rp_id,
        rp_name="Flow",
        user_name=user.username,
        user_id=int(user.id).to_bytes(8, "big"),
        user_display_name=user.username,
        authenticator_selection=AuthenticatorSelectionCriteria(
            authenticator_attachment=AuthenticatorAttachment.PLATFORM,
            resident_key=ResidentKeyRequirement.PREFERRED,
            user_verification=UserVerificationRequirement.REQUIRED,
        ),
        exclude_credentials=[
            PublicKeyCredentialDescriptor(id=base64url_to_bytes(row.credential_id)) for row in existing
        ],
    )
    _remember(options.challenge, rp_id, clean_origin, user.id)
    return json.loads(options_to_json(options))


def registration_verify(db: Session, user: AppUser, credential: dict) -> str:
    pending = _take(credential)
    if pending.user_id != user.id:
        raise ValueError("That sign-in expired. Try again.")
    try:
        verified = verify_registration_response(
            credential=credential,
            expected_challenge=pending.challenge,
            expected_rp_id=pending.rp_id,
            expected_origin=pending.origin,
            require_user_verification=True,
        )
    except WebAuthnException as exc:
        raise ValueError("Flow could not use biometrics on this phone.") from exc
    if not verified.user_verified:
        raise ValueError("Confirm with fingerprint or face")
    cred_id = bytes_to_base64url(verified.credential_id)
    row = db.query(WebAuthnCredential).filter(WebAuthnCredential.credential_id == cred_id).first()
    if row is None:
        row = WebAuthnCredential(
            user_id=user.id,
            credential_id=cred_id,
            public_key=bytes_to_base64url(verified.credential_public_key),
            sign_count=verified.sign_count,
        )
        db.add(row)
    else:
        row.user_id = user.id
        row.public_key = bytes_to_base64url(verified.credential_public_key)
        row.sign_count = verified.sign_count
    db.commit()
    return cred_id


def login_options(db: Session, username: str, origin: str) -> dict:
    rp_id, clean_origin = page_origin(origin)
    user = db.query(AppUser).filter(AppUser.username == (username or "").strip()).first()
    if user is None:
        raise ValueError("Sign in with your password first")
    rows = db.query(WebAuthnCredential).filter(WebAuthnCredential.user_id == user.id).all()
    if not rows:
        raise ValueError("Sign in with your password first")
    options = generate_authentication_options(
        rp_id=rp_id,
        allow_credentials=[
            PublicKeyCredentialDescriptor(id=base64url_to_bytes(row.credential_id)) for row in rows
        ],
        user_verification=UserVerificationRequirement.REQUIRED,
    )
    _remember(options.challenge, rp_id, clean_origin, user.id)
    return json.loads(options_to_json(options))


def login_verify(db: Session, credential: dict, user_agent: str | None) -> tuple[str, AppUser]:
    pending = _take(credential)
    cred_id = credential.get("id") if isinstance(credential, dict) else None
    if not isinstance(cred_id, str) or not cred_id:
        raise BiometricRejected("This phone is no longer recognised. Sign in with your password.")
    row = db.query(WebAuthnCredential).filter(WebAuthnCredential.credential_id == cred_id).first()
    if row is None or row.user_id != pending.user_id:
        raise BiometricRejected("This phone is no longer recognised. Sign in with your password.")
    try:
        verified = verify_authentication_response(
            credential=credential,
            expected_challenge=pending.challenge,
            expected_rp_id=pending.rp_id,
            expected_origin=pending.origin,
            credential_public_key=base64url_to_bytes(row.public_key),
            credential_current_sign_count=row.sign_count,
            require_user_verification=True,
        )
    except WebAuthnException as exc:
        raise ValueError("Flow could not use biometrics on this phone.") from exc
    if not verified.user_verified:
        raise ValueError("Confirm with fingerprint or face")
    row.sign_count = verified.new_sign_count
    user = db.get(AppUser, row.user_id)
    if user is None:
        raise BiometricRejected("This phone is no longer recognised. Sign in with your password.")
    token = _create_session(db, user, user_agent)
    return token, user


@router.post("/register/options")
def webauthn_register_options(
    payload: OriginIn,
    db: Session = Depends(get_local_db),
    authorization: str | None = Header(None),
):
    user = _local_user(db, authorization)
    try:
        return registration_options(db, user, payload.origin)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/register/verify")
def webauthn_register_verify(
    payload: CredentialIn,
    db: Session = Depends(get_local_db),
    authorization: str | None = Header(None),
):
    user = _local_user(db, authorization)
    try:
        cred_id = registration_verify(db, user, payload.credential)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"credential_id": cred_id, "username": user.username}


@router.post("/login/options")
def webauthn_login_options(payload: LoginOptionsIn, db: Session = Depends(get_local_db)):
    try:
        return login_options(db, payload.username, payload.origin)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/login/verify", response_model=AuthTokenOut)
def webauthn_login_verify(
    payload: CredentialIn,
    db: Session = Depends(get_local_db),
    user_agent: str | None = Header(None, alias="User-Agent"),
):
    try:
        token, user = login_verify(db, payload.credential, user_agent)
    except BiometricRejected as exc:
        raise HTTPException(401, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return AuthTokenOut(
        token=token,
        username=user.username,
        user_id=user.id,
        message="Logged in.",
        is_guest=False,
    )
