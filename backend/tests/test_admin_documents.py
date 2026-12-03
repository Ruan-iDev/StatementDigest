"""Admin cabinet folders nest, and a labelled file can be found and removed with its folder."""

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import UserProfile
from app.modules.practice import admin_documents
from app.modules.practice.models import PracticeAdminDocument, PracticeAdminFolder, PracticeSettings
from app.modules.practice.schemas import AdminFolderCreate, AdminFolderUpdate


def _db():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(
        bind=engine,
        tables=[
            UserProfile.__table__,
            PracticeSettings.__table__,
            PracticeAdminFolder.__table__,
            PracticeAdminDocument.__table__,
        ],
    )
    db = sessionmaker(bind=engine)()
    profile = UserProfile(name="Workshop")
    db.add(profile)
    db.commit()
    return db, profile


def test_nested_folders_and_search(tmp_path, monkeypatch):
    monkeypatch.setattr(admin_documents, "DATA_DIR", tmp_path)
    db, profile = _db()
    bank = admin_documents.create_folder(
        db, profile.id, AdminFolderCreate(name="Bank statements")
    )
    year = admin_documents.create_folder(
        db, profile.id, AdminFolderCreate(name="2026", parent_id=bank.id)
    )
    saved = admin_documents.save_document(
        db,
        profile.id,
        folder_id=year.id,
        label="March Capitec",
        filename="march.pdf",
        raw=b"%PDF-1.4 test",
    )
    assert saved.path == "Bank statements / 2026"
    assert saved.label == "March Capitec"
    assert (tmp_path / saved.filename).exists() is False
    stored = db.get(PracticeAdminDocument, saved.id)
    assert (tmp_path / stored.stored_path).is_file()

    found = admin_documents.search_cabinet(db, profile.id, "capitec")
    assert [row.label for row in found.documents] == ["March Capitec"]
    by_folder = admin_documents.search_cabinet(db, profile.id, "bank")
    assert {row.name for row in by_folder.folders} == {"Bank statements", "2026"}
    assert [row.label for row in by_folder.documents] == ["March Capitec"]

    cabinet = admin_documents.list_cabinet(db, profile.id, bank.id)
    assert [row.name for row in cabinet.folders] == ["2026"]
    assert cabinet.documents == []
    assert [crumb.name for crumb in cabinet.breadcrumbs] == ["Bank statements"]


def test_folder_cannot_move_inside_itself(tmp_path, monkeypatch):
    monkeypatch.setattr(admin_documents, "DATA_DIR", tmp_path)
    db, profile = _db()
    parent = admin_documents.create_folder(db, profile.id, AdminFolderCreate(name="Agreements"))
    child = admin_documents.create_folder(
        db, profile.id, AdminFolderCreate(name="Shareholders", parent_id=parent.id)
    )
    with pytest.raises(HTTPException) as caught:
        admin_documents.update_folder(
            db, profile.id, parent.id, AdminFolderUpdate(parent_id=child.id)
        )
    assert caught.value.status_code == 400


def test_delete_folder_removes_nested_file(tmp_path, monkeypatch):
    monkeypatch.setattr(admin_documents, "DATA_DIR", tmp_path)
    db, profile = _db()
    folder = admin_documents.create_folder(db, profile.id, AdminFolderCreate(name="Recons"))
    saved = admin_documents.save_document(
        db,
        profile.id,
        folder_id=folder.id,
        label="June recon",
        filename="june.xlsx",
        raw=b"sheet",
    )
    stored = db.get(PracticeAdminDocument, saved.id)
    path = tmp_path / stored.stored_path
    assert path.is_file()
    admin_documents.delete_folder(db, profile.id, folder.id)
    assert db.query(PracticeAdminFolder).count() == 0
    assert db.query(PracticeAdminDocument).count() == 0
    assert not path.exists()


def test_rejects_empty_and_unknown_files(tmp_path, monkeypatch):
    monkeypatch.setattr(admin_documents, "DATA_DIR", tmp_path)
    db, profile = _db()
    with pytest.raises(HTTPException) as empty:
        admin_documents.save_document(
            db, profile.id, folder_id=None, label="Blank", filename="note.pdf", raw=b""
        )
    assert empty.value.status_code == 400
    with pytest.raises(HTTPException) as blocked:
        admin_documents.save_document(
            db, profile.id, folder_id=None, label="Program", filename="run.exe", raw=b"MZ"
        )
    assert blocked.value.status_code == 400
    assert db.query(PracticeAdminDocument).count() == 0
