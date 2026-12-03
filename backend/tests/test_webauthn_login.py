"""Fingerprint or face sign-in. The password is not stored."""

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.main import _AUTH_PUBLIC_EXACT
from app.models import AppUser, WebAuthnCredential
from app.services.cloud_sync import SKIP_TABLES
from app.webauthn_flow import login_options, page_origin, registration_options, reset_for_tests


def _user_db():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(bind=engine, tables=[AppUser.__table__, WebAuthnCredential.__table__])
    db = sessionmaker(bind=engine, autoflush=False)()
    user = AppUser(username="ruan", password_hash="not-the-password")
    db.add(user)
    db.commit()
    return db, user


def test_localhost_can_use_biometrics_and_other_pages_cannot():
    assert page_origin("http://localhost:3470") == ("localhost", "http://localhost:3470")
    assert page_origin("http://localhost:3470/m") == ("localhost", "http://localhost:3470")
    assert page_origin("https://flow.example.com") == ("flow.example.com", "https://flow.example.com")
    with pytest.raises(ValueError, match="secure page"):
        page_origin("http://example.com")
    with pytest.raises(ValueError, match="localhost"):
        page_origin("http://127.0.0.1:3470")


def test_registration_asks_the_device_for_fingerprint_or_face():
    reset_for_tests()
    db, user = _user_db()
    options = registration_options(db, user, "http://localhost:3470")
    selection = options["authenticatorSelection"]
    assert options["rp"]["id"] == "localhost"
    assert options["challenge"]
    assert selection["authenticatorAttachment"] == "platform"
    assert selection["userVerification"] == "required"
    assert "password" not in WebAuthnCredential.__table__.columns.keys()
    db.close()
    reset_for_tests()


def test_biometrics_are_refused_until_a_password_sign_in_stores_one():
    reset_for_tests()
    db, _user = _user_db()
    with pytest.raises(ValueError, match="Sign in with your password first"):
        login_options(db, "ruan", "http://localhost:3470")
    db.close()
    reset_for_tests()


def test_the_phone_key_stays_off_the_cloud_and_login_needs_no_session():
    assert "webauthn_credentials" in SKIP_TABLES
    assert "/api/auth/webauthn/login/options" in _AUTH_PUBLIC_EXACT
    assert "/api/auth/webauthn/login/verify" in _AUTH_PUBLIC_EXACT
    assert "/api/auth/webauthn/register/options" not in _AUTH_PUBLIC_EXACT
