"""Shared PDF preview raster, without the auth middleware."""

import base64
import io

import pytest
from reportlab.lib.pagesizes import A4, landscape
from reportlab.pdfgen.canvas import Canvas

from app.modules.practice.document_pdf import PREVIEW_MAX_BYTES, preview_upload


def _pdf(pagesize, pages: int = 1) -> bytes:
    buf = io.BytesIO()
    canvas = Canvas(buf, pagesize=pagesize)
    for index in range(pages):
        canvas.drawString(36, 36, f"Preview {index + 1}")
        canvas.showPage()
    canvas.save()
    return buf.getvalue()


def _png(page: dict) -> bytes:
    raw = page["data_url"].split(",", 1)[1]
    return base64.b64decode(raw)


def test_preview_upload_renders_a_portrait_page():
    out = preview_upload(_pdf(A4))
    assert out["landscape"] is False
    assert len(out["pages"]) == 1
    assert out["pages"][0]["index"] == 0
    assert out["pages"][0]["data_url"].startswith("data:image/png;base64,")
    assert _png(out["pages"][0]).startswith(b"\x89PNG")


def test_preview_upload_marks_a_landscape_page():
    out = preview_upload(_pdf(landscape(A4)))
    assert out["landscape"] is True
    assert _png(out["pages"][0]).startswith(b"\x89PNG")


def test_preview_upload_rejects_a_file_that_is_not_a_pdf():
    with pytest.raises(ValueError, match="not a PDF"):
        preview_upload(b"not a pdf")


def test_preview_upload_rejects_a_broken_pdf():
    with pytest.raises(ValueError, match="not a PDF"):
        preview_upload(b"%PDF-1.4\nthis is not a pdf")


def test_preview_upload_rejects_a_file_over_25mb():
    raw = b"%PDF-1.4\n" + b"0" * PREVIEW_MAX_BYTES
    with pytest.raises(ValueError, match="25 MB"):
        preview_upload(raw)


def test_preview_upload_rejects_more_than_40_pages():
    with pytest.raises(ValueError, match="40 pages"):
        preview_upload(_pdf(A4, pages=41))
