"""Project groups, and merging one project file into another."""

from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import get_active_profile_id
from app.modules.cabinet.models import CabinetJob
from app.modules.practice.flags import require_feature
from app.modules.practice.models import (
    PracticeCostingSheet,
    PracticeDocument,
    PracticeEntry,
    PracticeExpense,
    PracticeProject,
    PracticeProjectBudget,
    PracticeProjectBudgetLine,
    PracticeProjectGroup,
    PracticeProjectRawCostLine,
    PracticeTravel,
    PracticeWage,
)
from app.modules.practice.schemas import (
    ProjectChecklistItem,
    ProjectGroupCreate,
    ProjectGroupOut,
    ProjectGroupUpdate,
    ProjectMerge,
    ProjectOut,
)

router = APIRouter(tags=["practice-projects"])

_CHILD_TABLES = (
    PracticeDocument,
    PracticeExpense,
    PracticeTravel,
    PracticeWage,
    PracticeEntry,
    PracticeCostingSheet,
    PracticeProjectBudgetLine,
    PracticeProjectRawCostLine,
    CabinetJob,
)


def _now() -> datetime:
    return datetime.utcnow()


def _clean_name(raw: str) -> str:
    name = " ".join((raw or "").split())
    if not name:
        raise HTTPException(400, "Group needs a name")
    if len(name) > 120:
        raise HTTPException(400, "Group name is too long")
    return name


def _groups(db: Session, profile_id: int) -> list[PracticeProjectGroup]:
    return (
        db.query(PracticeProjectGroup)
        .filter(PracticeProjectGroup.user_profile_id == profile_id)
        .order_by(PracticeProjectGroup.name.asc(), PracticeProjectGroup.id.asc())
        .all()
    )


def _group(db: Session, profile_id: int, group_id: int) -> PracticeProjectGroup:
    row = (
        db.query(PracticeProjectGroup)
        .filter(
            PracticeProjectGroup.id == group_id,
            PracticeProjectGroup.user_profile_id == profile_id,
        )
        .first()
    )
    if not row:
        raise HTTPException(404, "Group not found")
    return row


def ensure_group(db: Session, profile_id: int, group_id: int | None) -> None:
    if group_id is None:
        return
    _group(db, profile_id, group_id)


def _name_taken(db: Session, profile_id: int, name: str, *, skip_id: int | None = None) -> bool:
    wanted = name.casefold()
    for row in _groups(db, profile_id):
        if skip_id is not None and row.id == skip_id:
            continue
        if row.name.casefold() == wanted:
            return True
    return False


def list_groups(db: Session, profile_id: int) -> list[ProjectGroupOut]:
    require_feature(db, profile_id, "projects")
    return [ProjectGroupOut.model_validate(row) for row in _groups(db, profile_id)]


def create_group(db: Session, profile_id: int, body: ProjectGroupCreate) -> ProjectGroupOut:
    require_feature(db, profile_id, "projects")
    name = _clean_name(body.name)
    if _name_taken(db, profile_id, name):
        raise HTTPException(400, "A group with that name already exists")
    row = PracticeProjectGroup(
        user_profile_id=profile_id,
        name=name,
        created_at=_now(),
        updated_at=_now(),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return ProjectGroupOut.model_validate(row)


def update_group(db: Session, profile_id: int, group_id: int, body: ProjectGroupUpdate) -> ProjectGroupOut:
    require_feature(db, profile_id, "projects")
    row = _group(db, profile_id, group_id)
    name = _clean_name(body.name)
    if _name_taken(db, profile_id, name, skip_id=row.id):
        raise HTTPException(400, "A group with that name already exists")
    row.name = name
    row.updated_at = _now()
    db.commit()
    db.refresh(row)
    return ProjectGroupOut.model_validate(row)


def delete_group(db: Session, profile_id: int, group_id: int) -> None:
    require_feature(db, profile_id, "projects")
    row = _group(db, profile_id, group_id)
    projects = (
        db.query(PracticeProject)
        .filter(
            PracticeProject.user_profile_id == profile_id,
            PracticeProject.group_id == row.id,
        )
        .all()
    )
    for project in projects:
        project.group_id = None
    db.delete(row)
    db.commit()


def _project(db: Session, profile_id: int, project_id: int) -> PracticeProject:
    row = (
        db.query(PracticeProject)
        .filter(PracticeProject.id == project_id, PracticeProject.user_profile_id == profile_id)
        .first()
    )
    if not row:
        raise HTTPException(404, "Project not found")
    return row


def _reassign(db: Session, model, profile_id: int, source_id: int, keep_id: int) -> None:
    rows = (
        db.query(model)
        .filter(model.user_profile_id == profile_id, model.project_id == source_id)
        .all()
    )
    for row in rows:
        row.project_id = keep_id


def _merge_budget(db: Session, profile_id: int, source_id: int, keep_id: int) -> None:
    lines = (
        db.query(PracticeProjectBudgetLine)
        .filter(
            PracticeProjectBudgetLine.user_profile_id == profile_id,
            PracticeProjectBudgetLine.project_id == source_id,
        )
        .order_by(PracticeProjectBudgetLine.sort_order.asc(), PracticeProjectBudgetLine.id.asc())
        .all()
    )
    top = (
        db.query(PracticeProjectBudgetLine.sort_order)
        .filter(
            PracticeProjectBudgetLine.user_profile_id == profile_id,
            PracticeProjectBudgetLine.project_id == keep_id,
        )
        .order_by(PracticeProjectBudgetLine.sort_order.desc())
        .first()
    )
    start = int(top[0]) if top else 0
    for offset, line in enumerate(lines, start=1):
        line.project_id = keep_id
        line.sort_order = start + offset
    source_budget = (
        db.query(PracticeProjectBudget)
        .filter(
            PracticeProjectBudget.user_profile_id == profile_id,
            PracticeProjectBudget.project_id == source_id,
        )
        .first()
    )
    if not source_budget:
        return
    target_budget = (
        db.query(PracticeProjectBudget)
        .filter(
            PracticeProjectBudget.user_profile_id == profile_id,
            PracticeProjectBudget.project_id == keep_id,
        )
        .first()
    )
    if target_budget:
        db.delete(source_budget)
        return
    source_budget.project_id = keep_id


def _merge_raw_cost(db: Session, profile_id: int, source_id: int, keep_id: int) -> None:
    lines = (
        db.query(PracticeProjectRawCostLine)
        .filter(
            PracticeProjectRawCostLine.user_profile_id == profile_id,
            PracticeProjectRawCostLine.project_id == source_id,
        )
        .order_by(PracticeProjectRawCostLine.sort_order.asc(), PracticeProjectRawCostLine.id.asc())
        .all()
    )
    top = (
        db.query(PracticeProjectRawCostLine.sort_order)
        .filter(
            PracticeProjectRawCostLine.user_profile_id == profile_id,
            PracticeProjectRawCostLine.project_id == keep_id,
        )
        .order_by(PracticeProjectRawCostLine.sort_order.desc())
        .first()
    )
    start = int(top[0]) if top else 0
    for offset, line in enumerate(lines, start=1):
        line.project_id = keep_id
        line.sort_order = start + offset


def _merge_cover(keep: PracticeProject, source: PracticeProject) -> None:
    if keep.client_id is None and source.client_id is not None:
        keep.client_id = source.client_id
    if keep.started_on is None and source.started_on is not None:
        keep.started_on = source.started_on
    if keep.due_on is None and source.due_on is not None:
        keep.due_on = source.due_on
    source_summary = (source.summary or "").strip()
    keep_summary = (keep.summary or "").strip()
    if source_summary and source_summary not in keep_summary:
        keep.summary = f"{keep_summary}\n\nFrom {source.name}:\n{source_summary}".strip()
    existing = list(keep.checklist_json or [])
    seen = set()
    for item in existing:
        if isinstance(item, dict):
            seen.add(str(item.get("text") or "").strip().casefold())
    for item in source.checklist_json or []:
        if not isinstance(item, dict):
            continue
        text = str(item.get("text") or "").strip()
        if not text or text.casefold() in seen:
            continue
        existing.append(item)
        seen.add(text.casefold())
    keep.checklist_json = existing or None


def merge_projects(db: Session, profile_id: int, body: ProjectMerge) -> PracticeProject:
    require_feature(db, profile_id, "projects")
    keep = _project(db, profile_id, body.keep_id)
    source_ids = []
    for project_id in body.merge_ids:
        if project_id == keep.id or project_id in source_ids:
            continue
        source_ids.append(project_id)
    if not source_ids:
        raise HTTPException(400, "Choose at least two project files to merge")
    sources = [_project(db, profile_id, project_id) for project_id in source_ids]
    for source in sources:
        opened = (
            db.query(PracticeEntry)
            .filter(
                PracticeEntry.user_profile_id == profile_id,
                PracticeEntry.project_id == source.id,
                PracticeEntry.entry_type == "status",
                PracticeEntry.title == "Project opened",
            )
            .all()
        )
        for entry in opened:
            entry.title = f"Merged from {source.name}"[:240]
        for model in _CHILD_TABLES:
            if model is PracticeProjectBudgetLine or model is PracticeProjectRawCostLine:
                continue
            _reassign(db, model, profile_id, source.id, keep.id)
        _merge_budget(db, profile_id, source.id, keep.id)
        _merge_raw_cost(db, profile_id, source.id, keep.id)
        _merge_cover(keep, source)
        label = source.reference.strip() if source.reference else source.name
        db.add(
            PracticeEntry(
                user_profile_id=profile_id,
                project_id=keep.id,
                entry_type="note",
                title=f"Merged {label}"[:240],
                body="The paper trail, costs, wages, travel, quotes, invoices, costing, budget, and raw cost from that file now sit on this one.",
                occurred_on=_now().date(),
                created_at=_now(),
            )
        )
        # The API session does not autoflush. Deleting the source file would otherwise
        # load its trail and clear project_id on lines that were only moved in memory.
        db.flush()
        db.expire(source, ["entries"])
        db.delete(source)
    keep.updated_at = _now()
    db.commit()
    db.refresh(keep)
    return keep


@router.get("/project-groups", response_model=list[ProjectGroupOut])
def get_groups(
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    return list_groups(db, profile_id)


@router.post("/project-groups", response_model=ProjectGroupOut, status_code=201)
def post_group(
    body: ProjectGroupCreate,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    return create_group(db, profile_id, body)


@router.patch("/project-groups/{group_id}", response_model=ProjectGroupOut)
def patch_group(
    group_id: int,
    body: ProjectGroupUpdate,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    return update_group(db, profile_id, group_id, body)


@router.delete("/project-groups/{group_id}", status_code=204)
def remove_group(
    group_id: int,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    delete_group(db, profile_id, group_id)


def _merged_out(db: Session, profile_id: int, keep: PracticeProject) -> ProjectOut:
    checklist = []
    for item in keep.checklist_json or []:
        if not isinstance(item, dict):
            continue
        checklist.append(
            ProjectChecklistItem(
                id=str(item.get("id") or ""),
                text=str(item.get("text") or ""),
                done=bool(item.get("done")),
            )
        )
    count = (
        db.query(PracticeEntry)
        .filter(PracticeEntry.user_profile_id == profile_id, PracticeEntry.project_id == keep.id)
        .count()
    )
    return ProjectOut(
        id=keep.id,
        client_id=keep.client_id,
        client_name=keep.client.name if keep.client else None,
        group_id=keep.group_id,
        name=keep.name,
        reference=keep.reference,
        status=keep.status,
        started_on=keep.started_on,
        due_on=keep.due_on,
        summary=keep.summary,
        checklist=checklist,
        is_archived=bool(keep.is_archived),
        entry_count=count,
        created_at=keep.created_at,
        updated_at=keep.updated_at,
    )


@router.post("/projects/merge", response_model=ProjectOut)
def post_merge(
    body: ProjectMerge,
    db: Session = Depends(get_db),
    profile_id: int = Depends(get_active_profile_id),
):
    keep = merge_projects(db, profile_id, body)
    return _merged_out(db, profile_id, keep)
