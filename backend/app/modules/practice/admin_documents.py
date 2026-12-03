"""Work Flow admin filing cabinet. Nested folders and labelled files, kept off the ledgers."""

from __future__ import annotations

import uuid
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.config import DATA_DIR
from app.database import get_db
from app.deps import get_active_profile_id
from app.modules.practice.flags import require_feature
from app.modules.practice.models import PracticeAdminDocument, PracticeAdminFolder
from app.modules.practice.schemas import (
    AdminCabinetOut,
    AdminCrumb,
    AdminDocumentOut,
    AdminDocumentUpdate,
    AdminFolderCreate,
    AdminFolderOut,
    AdminFolderUpdate,
    AdminSearchOut,
)

router = APIRouter(prefix="/admin", tags=["practice-admin"])

_MAX_BYTES = 25 * 1024 * 1024
_ALLOWED = {
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".txt": "text/plain",
    ".csv": "text/csv",
    ".doc": "application/msword",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xls": "application/vnd.ms-excel",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".ppt": "application/vnd.ms-powerpoint",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".zip": "application/zip",
}


def _now() -> datetime:
    return datetime.utcnow()


def _clean_name(raw: str, *, limit: int, what: str) -> str:
    name = " ".join((raw or "").split())
    if not name:
        raise HTTPException(400, f"{what} needs a name")
    if len(name) > limit:
        raise HTTPException(400, f"{what} is too long")
    if "/" in name or "\\" in name:
        raise HTTPException(400, f"{what} cannot contain a slash")
    return name


def _folders(db: Session, profile_id: int) -> list[PracticeAdminFolder]:
    return (
        db.query(PracticeAdminFolder)
        .filter(PracticeAdminFolder.user_profile_id == profile_id)
        .order_by(PracticeAdminFolder.name.asc(), PracticeAdminFolder.id.asc())
        .all()
    )


def _folder(db: Session, profile_id: int, folder_id: int) -> PracticeAdminFolder:
    row = (
        db.query(PracticeAdminFolder)
        .filter(
            PracticeAdminFolder.id == folder_id,
            PracticeAdminFolder.user_profile_id == profile_id,
        )
        .first()
    )
    if not row:
        raise HTTPException(404, "Folder not found")
    return row


def _document(db: Session, profile_id: int, document_id: int) -> PracticeAdminDocument:
    row = (
        db.query(PracticeAdminDocument)
        .filter(
            PracticeAdminDocument.id == document_id,
            PracticeAdminDocument.user_profile_id == profile_id,
        )
        .first()
    )
    if not row:
        raise HTTPException(404, "Document not found")
    return row


def _require_parent(db: Session, profile_id: int, parent_id: int | None) -> None:
    if parent_id is None:
        return
    _folder(db, profile_id, parent_id)


def _sibling_taken(
    db: Session,
    profile_id: int,
    parent_id: int | None,
    name: str,
    *,
    skip_id: int | None = None,
) -> bool:
    query = db.query(PracticeAdminFolder).filter(
        PracticeAdminFolder.user_profile_id == profile_id,
        PracticeAdminFolder.parent_id == parent_id,
    )
    wanted = name.casefold()
    for row in query.all():
        if skip_id is not None and row.id == skip_id:
            continue
        if row.name.casefold() == wanted:
            return True
    return False


def _descendant_ids(folders: list[PracticeAdminFolder], folder_id: int) -> set[int]:
    children: dict[int | None, list[int]] = {}
    for row in folders:
        children.setdefault(row.parent_id, []).append(row.id)
    seen: set[int] = set()
    stack = [folder_id]
    while stack:
        current = stack.pop()
        if current in seen:
            continue
        seen.add(current)
        stack.extend(children.get(current, []))
    return seen


def _path_names(by_id: dict[int, PracticeAdminFolder], folder_id: int | None) -> list[str]:
    names: list[str] = []
    seen: set[int] = set()
    current = folder_id
    while current and current not in seen:
        row = by_id.get(current)
        if not row:
            break
        seen.add(current)
        names.append(row.name)
        current = row.parent_id
    names.reverse()
    return names


def _folder_out(row: PracticeAdminFolder, by_id: dict[int, PracticeAdminFolder]) -> AdminFolderOut:
    return AdminFolderOut(
        id=row.id,
        parent_id=row.parent_id,
        name=row.name,
        path=" / ".join(_path_names(by_id, row.id)),
    )


def _document_out(row: PracticeAdminDocument, by_id: dict[int, PracticeAdminFolder]) -> AdminDocumentOut:
    return AdminDocumentOut(
        id=row.id,
        folder_id=row.folder_id,
        label=row.label,
        filename=row.original_filename,
        content_type=row.content_type,
        size_bytes=row.size_bytes,
        path=" / ".join(_path_names(by_id, row.folder_id)),
        created_at=row.created_at,
    )


def _breadcrumbs(by_id: dict[int, PracticeAdminFolder], folder_id: int | None) -> list[AdminCrumb]:
    names = _path_names(by_id, folder_id)
    if not folder_id:
        return []
    ids: list[int] = []
    seen: set[int] = set()
    current: int | None = folder_id
    while current and current not in seen:
        row = by_id.get(current)
        if not row:
            break
        seen.add(current)
        ids.append(row.id)
        current = row.parent_id
    ids.reverse()
    return [AdminCrumb(id=folder_id, name=name) for folder_id, name in zip(ids, names)]


def list_cabinet(db: Session, profile_id: int, folder_id: int | None) -> AdminCabinetOut:
    require_feature(db, profile_id, "projects")
    folders = _folders(db, profile_id)
    by_id = {row.id: row for row in folders}
    if folder_id is not None:
        _require_parent(db, profile_id, folder_id)
    children = [row for row in folders if row.parent_id == folder_id]
    documents = (
        db.query(PracticeAdminDocument)
        .filter(
            PracticeAdminDocument.user_profile_id == profile_id,
            PracticeAdminDocument.folder_id == folder_id,
        )
        .order_by(PracticeAdminDocument.label.asc(), PracticeAdminDocument.id.asc())
        .all()
    )
    return AdminCabinetOut(
        folder_id=folder_id,
        breadcrumbs=_breadcrumbs(by_id, folder_id),
        folders=[_folder_out(row, by_id) for row in children],
        documents=[_document_out(row, by_id) for row in documents],
        tree=[_folder_out(row, by_id) for row in folders],
    )


def search_cabinet(db: Session, profile_id: int, query: str) -> AdminSearchOut:
    require_feature(db, profile_id, "projects")
    term = " ".join(query.split()).casefold()
    if len(term) < 2:
        raise HTTPException(400, "Type at least two characters to search")
    folders = _folders(db, profile_id)
    by_id = {row.id: row for row in folders}
    folder_hits = [
        row
        for row in folders
        if term in row.name.casefold() or term in " / ".join(_path_names(by_id, row.id)).casefold()
    ]
    documents = (
        db.query(PracticeAdminDocument)
        .filter(PracticeAdminDocument.user_profile_id == profile_id)
        .order_by(PracticeAdminDocument.label.asc(), PracticeAdminDocument.id.asc())
        .all()
    )
    doc_hits = []
    for row in documents:
        path = " / ".join(_path_names(by_id, row.folder_id)).casefold()
        haystack = " ".join([row.label.casefold(), row.original_filename.casefold(), path])
        if term in haystack:
            doc_hits.append(row)
    return AdminSearchOut(
        folders=[_folder_out(row, by_id) for row in folder_hits],
        documents=[_document_out(row, by_id) for row in doc_hits],
    )


def create_folder(db: Session, profile_id: int, body: AdminFolderCreate) -> AdminFolderOut:
    require_feature(db, profile_id, "projects")
    name = _clean_name(body.name, limit=80, what="Folder name")
    _require_parent(db, profile_id, body.parent_id)
    if _sibling_taken(db, profile_id, body.parent_id, name):
        raise HTTPException(400, "A folder with that name is already here")
    row = PracticeAdminFolder(
        user_profile_id=profile_id,
        parent_id=body.parent_id,
        name=name,
        created_at=_now(),
        updated_at=_now(),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    by_id = {item.id: item for item in _folders(db, profile_id)}
    return _folder_out(row, by_id)


def update_folder(db: Session, profile_id: int, folder_id: int, body: AdminFolderUpdate) -> AdminFolderOut:
    require_feature(db, profile_id, "projects")
    row = _folder(db, profile_id, folder_id)
    data = body.model_dump(exclude_unset=True)
    folders = _folders(db, profile_id)
    if "parent_id" in data:
        parent_id = data["parent_id"]
        if parent_id == row.id or (parent_id is not None and parent_id in _descendant_ids(folders, row.id)):
            raise HTTPException(400, "A folder cannot sit inside itself")
        _require_parent(db, profile_id, parent_id)
        row.parent_id = parent_id
    if "name" in data and data["name"] is not None:
        row.name = _clean_name(data["name"], limit=80, what="Folder name")
    if _sibling_taken(db, profile_id, row.parent_id, row.name, skip_id=row.id):
        raise HTTPException(400, "A folder with that name is already here")
    row.updated_at = _now()
    db.commit()
    db.refresh(row)
    by_id = {item.id: item for item in _folders(db, profile_id)}
    return _folder_out(row, by_id)


def _stored_file(row: PracticeAdminDocument) -> Path | None:
    root = (DATA_DIR / "practice_admin_docs" / str(row.user_profile_id)).resolve()
    path = (DATA_DIR / row.stored_path).resolve()
    if root not in path.parents or not path.is_file():
        return None
    return path


def _delete_stored(row: PracticeAdminDocument) -> None:
    path = _stored_file(row)
    if path:
        path.unlink(missing_ok=True)


def delete_folder(db: Session, profile_id: int, folder_id: int) -> None:
    require_feature(db, profile_id, "projects")
    _folder(db, profile_id, folder_id)
    folders = _folders(db, profile_id)
    doomed = _descendant_ids(folders, folder_id)
    documents = (
        db.query(PracticeAdminDocument)
        .filter(
            PracticeAdminDocument.user_profile_id == profile_id,
            PracticeAdminDocument.folder_id.in_(doomed),
        )
        .all()
    )
    for doc in documents:
        _delete_stored(doc)
        db.delete(doc)
    pending = [row for row in folders if row.id in doomed]
    while pending:
        child_ids = {row.parent_id for row in pending if row.parent_id in doomed}
        ready = [row for row in pending if row.id not in child_ids] or pending
        for row in ready:
            db.delete(row)
        pending = [row for row in pending if row not in ready]
    db.commit()


def save_document(
    db: Session,
    profile_id: int,
    *,
    folder_id: int | None,
    label: str,
    filename: str,
    raw: bytes,
) -> AdminDocumentOut:
    require_feature(db, profile_id, "projects")
    _require_parent(db, profile_id, folder_id)
    clean_label = _clean_name(label, limit=160, what="Label")
    original = Path(filename or "document").name.strip() or "document"
    if len(original) > 240:
        original = original[:240]
    ext = Path(original).suffix.lower()
    media = _ALLOWED.get(ext)
    if not media:
        raise HTTPException(400, "Use a PDF, image, text, spreadsheet, Word, PowerPoint, or zip file")
    if not raw:
        raise HTTPException(400, "That file is empty")
    if len(raw) > _MAX_BYTES:
        raise HTTPException(400, "Document must be 25 MB or smaller")
    rel = f"practice_admin_docs/{profile_id}/{uuid.uuid4().hex}{ext}"
    dest = DATA_DIR / rel
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(raw)
    row = PracticeAdminDocument(
        user_profile_id=profile_id,
        folder_id=folder_id,
        label=clean_label,
        original_filename=original,
        stored_path=rel,
        content_type=media,
        size_bytes=len(raw),
        created_at=_now(),
        updated_at=_now(),
    )
    db.add(row)
    try:
        db.commit()
    except Exception:
        dest.unlink(missing_ok=True)
        raise
    db.refresh(row)
    by_id = {item.id: item for item in _folders(db, profile_id)}
    return _document_out(row, by_id)


def update_document(
    db: Session,
    profile_id: int,
    document_id: int,
    body: AdminDocumentUpdate,
) -> AdminDocumentOut:
    require_feature(db, profile_id, "projects")
    row = _document(db, profile_id, document_id)
    data = body.model_dump(exclude_unset=True)
    if "label" in data and data["label"] is not None:
        row.label = _clean_name(data["label"], limit=160, what="Label")
    if "folder_id" in data:
        _require_parent(db, profile_id, data["folder_id"])
        row.folder_id = data["folder_id"]
    row.updated_at = _now()
    db.commit()
    db.refresh(row)
    by_id = {item.id: item for item in _folders(db, profile_id)}
    return _document_out(row, by_id)


def delete_document(db: Session, profile_id: int, document_id: int) -> None:
    require_feature(db, profile_id, "projects")
    row = _document(db, profile_id, document_id)
    _delete_stored(row)
    db.delete(row)
    db.commit()


def document_file(db: Session, profile_id: int, document_id: int, *, download: bool) -> FileResponse:
    require_feature(db, profile_id, "projects")
    row = _document(db, profile_id, document_id)
    path = _stored_file(row)
    if not path:
        raise HTTPException(404, "Document file is missing")
    return FileResponse(
        path,
        media_type=row.content_type,
        filename=row.original_filename,
        content_disposition_type="attachment" if download else "inline",
    )


@router.get("/cabinet", response_model=AdminCabinetOut)
def get_cabinet(
    folder_id: int | None = None,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    return list_cabinet(db, profile_id, folder_id)


@router.get("/search", response_model=AdminSearchOut)
def get_search(
    q: str = Query(min_length=2, max_length=120),
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    return search_cabinet(db, profile_id, q)


@router.post("/folders", response_model=AdminFolderOut, status_code=201)
def post_folder(
    body: AdminFolderCreate,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    return create_folder(db, profile_id, body)


@router.patch("/folders/{folder_id}", response_model=AdminFolderOut)
def patch_folder(
    folder_id: int,
    body: AdminFolderUpdate,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    return update_folder(db, profile_id, folder_id, body)


@router.delete("/folders/{folder_id}", status_code=204)
def remove_folder(
    folder_id: int,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    delete_folder(db, profile_id, folder_id)


@router.post("/documents", response_model=AdminDocumentOut, status_code=201)
async def post_document(
    file: UploadFile = File(...),
    label: str = Form(...),
    folder_id: int | None = Form(None),
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    raw = await file.read()
    return save_document(
        db,
        profile_id,
        folder_id=folder_id,
        label=label,
        filename=file.filename or "document",
        raw=raw,
    )


@router.patch("/documents/{document_id}", response_model=AdminDocumentOut)
def patch_document(
    document_id: int,
    body: AdminDocumentUpdate,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    return update_document(db, profile_id, document_id, body)


@router.delete("/documents/{document_id}", status_code=204)
def remove_document(
    document_id: int,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    delete_document(db, profile_id, document_id)


@router.get("/documents/{document_id}/file")
def get_document_file(
    document_id: int,
    download: bool = False,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    return document_file(db, profile_id, document_id, download=download)
