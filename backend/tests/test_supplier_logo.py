"""A supplier can keep a small logo. Clients cannot."""

import asyncio
from datetime import datetime

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import UserProfile
from app.modules.practice import api as practice_api
from app.modules.practice.api import delete_party_logo, get_party_logo, upload_party_logo
from app.modules.practice.models import PracticeParty


class _Upload:
    def __init__(self, filename: str, data: bytes):
        self.filename = filename
        self._data = data

    async def read(self):
        return self._data


def _session():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(
        bind=engine,
        tables=[UserProfile.__table__, PracticeParty.__table__],
    )
    db = sessionmaker(bind=engine)()
    profile = UserProfile(name="Test")
    db.add(profile)
    db.flush()
    supplier = PracticeParty(
        user_profile_id=profile.id,
        kind="supplier",
        party_type="business",
        name="Timber Co",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    client = PracticeParty(
        user_profile_id=profile.id,
        kind="client",
        party_type="individual",
        name="Ada",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add_all([supplier, client])
    db.commit()
    return db, profile, supplier, client


def test_supplier_logo_is_stored_and_can_be_removed(tmp_path, monkeypatch):
    monkeypatch.setattr(practice_api, "DATA_DIR", tmp_path)
    monkeypatch.setattr(practice_api, "ensure_data_dirs", lambda: None)
    db, profile, supplier, _client = _session()

    saved = asyncio.run(
        upload_party_logo(supplier.id, _Upload("mark.png", b"\x89PNG\r\n"), db, profile.id)
    )
    assert saved.has_logo is True
    assert saved.name == "Timber Co"
    row = db.get(PracticeParty, supplier.id)
    assert row is not None and row.logo_path
    stored = row.logo_path
    assert (tmp_path / stored).is_file()

    shown = get_party_logo(supplier.id, db, profile.id)
    assert shown.path == tmp_path / stored

    cleared = delete_party_logo(supplier.id, db, profile.id)
    assert cleared.has_logo is False
    assert db.get(PracticeParty, supplier.id).logo_path is None
    assert not (tmp_path / stored).exists()


def test_a_client_cannot_take_a_supplier_logo(tmp_path, monkeypatch):
    monkeypatch.setattr(practice_api, "DATA_DIR", tmp_path)
    monkeypatch.setattr(practice_api, "ensure_data_dirs", lambda: None)
    db, profile, _supplier, client = _session()

    with pytest.raises(HTTPException) as raised:
        asyncio.run(upload_party_logo(client.id, _Upload("mark.png", b"\x89PNG\r\n"), db, profile.id))

    assert raised.value.status_code == 400
    assert db.get(PracticeParty, client.id).logo_path is None
