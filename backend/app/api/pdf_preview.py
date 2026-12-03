"""Shared in-app PDF preview. Quotes and invoices keep their own route."""

from fastapi import APIRouter, File, HTTPException, UploadFile
from pydantic import BaseModel, Field

from app.modules.practice.document_pdf import preview_upload

router = APIRouter(tags=["pdf-preview"])


class PdfPreviewPageOut(BaseModel):
    index: int
    data_url: str


class PdfPreviewOut(BaseModel):
    landscape: bool
    pages: list[PdfPreviewPageOut] = Field(default_factory=list)


@router.post("/pdf-preview", response_model=PdfPreviewOut)
async def pdf_preview(file: UploadFile = File(...)):
    """Rasterise an uploaded PDF the same way a quote or invoice preview is shown."""
    raw = await file.read()
    try:
        return preview_upload(raw)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
