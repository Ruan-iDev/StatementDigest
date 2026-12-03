"""Paid invoice stamp on the PDF printout."""

from datetime import date
from decimal import Decimal
from types import SimpleNamespace

from app.modules.practice.document_pdf import (
    generate_document_pdf,
    invoice_is_paid,
    merge_pdfs,
    rasterize_pdf_pages,
)


def _invoice(status: str, number: str = "INV-001") -> SimpleNamespace:
    line = SimpleNamespace(
        item="Labour",
        description="Kitchen install",
        quantity=Decimal("1"),
        unit_price=Decimal("1500.00"),
        amount=Decimal("1500.00"),
    )
    return SimpleNamespace(
        kind="invoice",
        number=number,
        title="Kitchen",
        status=status,
        issued_on=date(2026, 3, 1),
        issuer_snapshot={"name": "Flow Test"},
        client_snapshot={"name": "Client Co"},
        lines=[line],
        vat_enabled=False,
        subtotal=Decimal("1500.00"),
        vat_amount=Decimal("0"),
        vat_rate=Decimal("0"),
        amount=Decimal("1500.00"),
        bank_snapshot=None,
        disclaimer_snapshot=None,
        notes_json=None,
        notes=None,
    )


def _pdf_text(pdf_bytes: bytes) -> str:
    import pypdfium2 as pdfium

    pdf = pdfium.PdfDocument(pdf_bytes)
    try:
        text = ""
        for i in range(len(pdf)):
            text += pdf[i].get_textpage().get_text_bounded()
    finally:
        pdf.close()
    return text


def test_invoice_is_paid_helper():
    assert invoice_is_paid(_invoice("paid"))
    assert not invoice_is_paid(_invoice("draft"))
    assert not invoice_is_paid(SimpleNamespace(kind="quote", status="paid"))


def test_paid_invoice_pdf_has_stamp():
    pdf_bytes = generate_document_pdf(_invoice("paid"), currency="ZAR")
    assert pdf_bytes.startswith(b"%PDF")
    pages = rasterize_pdf_pages(pdf_bytes, resolution=72)
    assert pages, "Paid invoice PDF should rasterize"
    text = _pdf_text(pdf_bytes)
    assert "PAID" in text
    assert "Thank you" in text
    assert "INV-001" in text


def test_part_paid_invoice_lists_the_receipt_and_the_due_amount():
    pdf_bytes = generate_document_pdf(
        _invoice("draft"),
        currency="ZAR",
        payments=[(date(2026, 3, 12), Decimal("500.00"))],
        balance_due=Decimal("1000.00"),
    )
    text = _pdf_text(pdf_bytes)
    assert "Payment 1" in text
    assert "12 Mar 2026" in text
    assert "Thank you" in text
    assert "R 500.00" in text
    assert "Balance due" in text
    assert "R 1,000.00" in text
    assert "PAID" not in text


def test_settled_invoice_lists_each_receipt_and_hides_the_due_amount():
    pdf_bytes = generate_document_pdf(
        _invoice("paid"),
        currency="ZAR",
        payments=[
            (date(2026, 3, 2), Decimal("400.00")),
            (date(2026, 3, 20), Decimal("1100.00")),
        ],
        balance_due=Decimal("0.00"),
    )
    text = _pdf_text(pdf_bytes)
    assert "Payment 1" in text
    assert "Payment 2" in text
    assert "2 Mar 2026" in text
    assert "20 Mar 2026" in text
    assert text.count("Thank you") >= 2
    assert "R 400.00" in text
    assert "R 1,100.00" in text
    assert "Balance due" not in text


def test_invoice_with_no_receipt_does_not_invent_a_payment_line():
    pdf_bytes = generate_document_pdf(
        _invoice("draft"),
        currency="ZAR",
        payments=[],
        balance_due=Decimal("1500.00"),
    )
    text = _pdf_text(pdf_bytes)
    assert "Payment 1" not in text
    assert "Balance due" not in text


def test_unpaid_invoice_pdf_has_no_stamp():
    pdf_bytes = generate_document_pdf(_invoice("draft"), currency="ZAR")
    assert pdf_bytes.startswith(b"%PDF")
    text = _pdf_text(pdf_bytes)
    assert "PAID" not in text
    assert "Thank you" not in text
    assert "INV-001" in text


def test_merge_invoice_pdfs_keeps_each_number():
    paid = generate_document_pdf(_invoice("paid", "INV-001"), currency="ZAR")
    unpaid = generate_document_pdf(_invoice("draft", "INV-002"), currency="ZAR")
    merged = merge_pdfs([paid, unpaid])
    assert merged.startswith(b"%PDF")
    import pypdfium2 as pdfium

    pdf = pdfium.PdfDocument(merged)
    try:
        assert len(pdf) == 2
        text = ""
        for i in range(len(pdf)):
            text += pdf[i].get_textpage().get_text_bounded()
    finally:
        pdf.close()
    assert "INV-001" in text
    assert "INV-002" in text
    assert "PAID" in text
