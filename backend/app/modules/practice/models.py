"""Practice tables. Prefixed so they never collide with core statement/ledger tables."""

from __future__ import annotations

import enum
from datetime import date, datetime
from typing import Optional

from decimal import Decimal

from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Integer, JSON, Numeric, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


class PartyKind(str, enum.Enum):
    CLIENT = "client"  # debtor
    SUPPLIER = "supplier"  # creditor


class ProjectStatus(str, enum.Enum):
    OPEN = "open"
    ON_HOLD = "on_hold"
    COMPLETED = "completed"
    CANCELLED = "cancelled"


class EntryType(str, enum.Enum):
    NOTE = "note"
    QUOTE = "quote"
    INVOICE = "invoice"
    RFQ = "rfq"
    EXPENSE = "expense"
    FILE = "file"
    STATUS = "status"
    TASK = "task"
    PAYMENT = "payment"
    MEETING = "meeting"
    WAGE = "wage"
    TRAVEL = "travel"
    COSTING = "costing"


class DocumentKind(str, enum.Enum):
    QUOTE = "quote"
    INVOICE = "invoice"
    RFQ = "rfq"


class DocumentStatus(str, enum.Enum):
    DRAFT = "draft"
    SENT = "sent"
    ACCEPTED = "accepted"
    DECLINED = "declined"
    INVOICED = "invoiced"
    PAID = "paid"
    VOID = "void"


class PracticeParty(Base):
    """Client (debtor) or supplier (creditor) card."""

    __tablename__ = "practice_parties"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_profile_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("user_profiles.id"), nullable=False, index=True
    )
    kind: Mapped[str] = mapped_column(String(20), nullable=False, index=True)
    # individual | business — business shows CIPC / VAT on quotes and invoices
    party_type: Mapped[str] = mapped_column(String(20), nullable=False, default="individual")
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    business_registration_number: Mapped[Optional[str]] = mapped_column(String(80), nullable=True)
    trading_name: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    contact_name: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    email: Mapped[Optional[str]] = mapped_column(String(300), nullable=True)
    phone: Mapped[Optional[str]] = mapped_column(String(80), nullable=True)
    address_line1: Mapped[Optional[str]] = mapped_column(String(300), nullable=True)
    address_line2: Mapped[Optional[str]] = mapped_column(String(300), nullable=True)
    city: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    postal_code: Mapped[Optional[str]] = mapped_column(String(40), nullable=True)
    country: Mapped[Optional[str]] = mapped_column(String(120), nullable=True, default="South Africa")
    tax_number: Mapped[Optional[str]] = mapped_column(String(80), nullable=True)
    vat_number: Mapped[Optional[str]] = mapped_column(String(80), nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # Supplier mark shown in the Suppliers library. Clients do not use it.
    logo_path: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    # This client only. New invoices use the prefix. Issued invoices keep their numbers.
    invoice_prefix_override: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    invoice_prefix: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow
    )

    projects: Mapped[list["PracticeProject"]] = relationship(back_populates="client")


class PracticeProjectGroup(Base):
    """A labelled set of project files, such as one contractor's jobs."""

    __tablename__ = "practice_project_groups"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_profile_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("user_profiles.id"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class PracticeProject(Base):
    """A job / project file — the spine of Practice."""

    __tablename__ = "practice_projects"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_profile_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("user_profiles.id"), nullable=False, index=True
    )
    client_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("practice_parties.id"), nullable=True, index=True
    )
    group_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("practice_project_groups.id"), nullable=True, index=True
    )
    name: Mapped[str] = mapped_column(String(240), nullable=False)
    reference: Mapped[Optional[str]] = mapped_column(String(80), nullable=True)
    status: Mapped[str] = mapped_column(String(30), nullable=False, default=ProjectStatus.OPEN.value)
    started_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    due_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    summary: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    checklist_json: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow
    )

    client: Mapped[Optional["PracticeParty"]] = relationship(back_populates="projects")
    entries: Mapped[list["PracticeEntry"]] = relationship(
        back_populates="project", order_by="PracticeEntry.occurred_on.asc()"
    )


class PracticeSettings(Base):
    """Per-workspace on/off switches for value-added Practice features."""

    __tablename__ = "practice_settings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_profile_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("user_profiles.id"), nullable=False, unique=True, index=True
    )
    quotes_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    invoices_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    projects_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    # Sidebar modules for this workspace. Quotes, invoices, and projects stay inside Work Flow.
    ledger_flow_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    work_flow_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    cabinet_flow_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    stone_flow_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    # One Practice logo for quotes, invoices, and project statements
    logo_path: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    # When True, From/issuer on quotes & invoices uses My Profile. Default off.
    use_profile_issuer: Mapped[bool] = mapped_column(Boolean, default=False)
    issuer_json: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
    # Shared VAT for the whole Practice workspace (quotes, invoices, later surfaces).
    vat_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    vat_rate: Mapped[Decimal] = mapped_column(Numeric(6, 3), default=Decimal("15.000"))
    # Family default markups: {"timber": "40.00", ...}. A blank product markup uses this.
    product_markup_defaults: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow
    )


class PracticeTemplate(Base):
    """Per-kind document defaults. Quotes and invoices never share these fields."""

    __tablename__ = "practice_templates"
    __table_args__ = (
        UniqueConstraint("user_profile_id", "kind", name="uq_practice_template_profile_kind"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_profile_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("user_profiles.id"), nullable=False, index=True
    )
    kind: Mapped[str] = mapped_column(String(20), nullable=False)  # quote | invoice | rfq
    # Legacy columns — VAT now lives on PracticeSettings. Left in place for SQLite.
    vat_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    vat_rate: Mapped[Decimal] = mapped_column(Numeric(6, 3), default=Decimal("15.000"))
    # Sequence: QTE-001 / INV-001 — system increments number_next after each save
    number_prefix: Mapped[str] = mapped_column(String(20), nullable=False, default="QTE")
    number_width: Mapped[int] = mapped_column(Integer, nullable=False, default=3)
    number_next: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    bank_name: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    bank_account_name: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    bank_account_number: Mapped[Optional[str]] = mapped_column(String(80), nullable=True)
    bank_branch_code: Mapped[Optional[str]] = mapped_column(String(40), nullable=True)
    bank_extra: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    disclaimer: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow
    )


class PracticeDocument(Base):
    """Quote, invoice, or RFQ. Independent of projects; may optionally sit on a project file."""

    __tablename__ = "practice_documents"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_profile_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("user_profiles.id"), nullable=False, index=True
    )
    kind: Mapped[str] = mapped_column(String(20), nullable=False, index=True)
    number: Mapped[str] = mapped_column(String(40), nullable=False)
    title: Mapped[str] = mapped_column(String(240), nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, default=Decimal("0.00"))
    issued_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    due_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    party_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("practice_parties.id"), nullable=True, index=True
    )
    project_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("practice_projects.id"), nullable=True, index=True
    )
    # Invoice only — Work Flow income ledger
    income_ledger_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("practice_ledgers.id"), nullable=True, index=True
    )
    source_quote_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("practice_documents.id"), nullable=True, index=True
    )
    status: Mapped[str] = mapped_column(String(30), nullable=False, default=DocumentStatus.DRAFT.value)
    # Set when an invoice is cancelled through a credit note. The row stays.
    credit_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # Ordered note blocks: [{type: text|image, body?, path?, filename?}]
    notes_json: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)
    vat_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    vat_rate: Mapped[Decimal] = mapped_column(Numeric(6, 3), default=Decimal("15.000"))
    subtotal: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, default=Decimal("0.00"))
    vat_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, default=Decimal("0.00"))
    issuer_snapshot: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
    client_snapshot: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
    bank_snapshot: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
    disclaimer_snapshot: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow
    )

    party: Mapped[Optional["PracticeParty"]] = relationship()
    project: Mapped[Optional["PracticeProject"]] = relationship()
    lines: Mapped[list["PracticeDocumentLine"]] = relationship(
        back_populates="document",
        order_by="PracticeDocumentLine.sort_order",
        cascade="all, delete-orphan",
    )


class PracticeDocumentLine(Base):
    """A line on a quote, invoice, or RFQ."""

    __tablename__ = "practice_document_lines"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    document_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("practice_documents.id"), nullable=False, index=True
    )
    item: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    description: Mapped[str] = mapped_column(String(800), nullable=False, default="")
    quantity: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, default=Decimal("1.00"))
    unit_price: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, default=Decimal("0.00"))
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, default=Decimal("0.00"))
    sort_order: Mapped[int] = mapped_column(Integer, default=0)

    document: Mapped["PracticeDocument"] = relationship(back_populates="lines")


class PracticeLedger(Base):
    """Work Flow ledgers — separate from Ledger Flow. Copied once from core ledgers."""

    __tablename__ = "practice_ledgers"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_profile_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("user_profiles.id"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    type: Mapped[str] = mapped_column(String(50), nullable=False)  # income | expense
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    source_ledger_id: Mapped[Optional[int]] = mapped_column(Integer, nullable=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow
    )


class PracticeExpense(Base):
    """Running cost on a project file, assigned to a Work Flow expense ledger."""

    __tablename__ = "practice_expenses"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_profile_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("user_profiles.id"), nullable=False, index=True
    )
    project_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("practice_projects.id"), nullable=False, index=True
    )
    ledger_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("practice_ledgers.id"), nullable=False, index=True
    )
    supplier_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("practice_parties.id"), nullable=True, index=True
    )
    description: Mapped[str] = mapped_column(String(240), nullable=False)
    vendor_name: Mapped[Optional[str]] = mapped_column(String(240), nullable=True)
    # amount is the line total posted to the ledger: quantity × unit_amount.
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False)
    quantity: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, default=Decimal("1.00"))
    unit_amount: Mapped[Optional[Decimal]] = mapped_column(Numeric(18, 2), nullable=True)
    incurred_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    # Refund owed back to a staff member. staff_id is only set while is_refund is on.
    is_refund: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    staff_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("practice_staff.id"), nullable=True, index=True
    )
    refund_paid: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    refund_paid_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    project: Mapped[Optional["PracticeProject"]] = relationship()


class PracticeTravel(Base):
    """Fuel / mileage on a project file. All figures are entered by hand."""

    __tablename__ = "practice_travels"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_profile_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("user_profiles.id"), nullable=False, index=True
    )
    project_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("practice_projects.id"), nullable=False, index=True
    )
    staff_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("practice_staff.id"), nullable=False, index=True
    )
    ledger_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("practice_ledgers.id"), nullable=False, index=True
    )
    km: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, default=Decimal("0.00"))
    price_per_litre: Mapped[Decimal] = mapped_column(
        Numeric(18, 4), nullable=False, default=Decimal("0.0000")
    )
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, default=Decimal("0.00"))
    occurred_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    is_refund: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    refund_paid: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    refund_paid_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    project: Mapped[Optional["PracticeProject"]] = relationship()


class PracticeProduct(Base):
    """Reusable quote/invoice lines — goods, labour, or anything else that repeats.

    Table name stays ``practice_stock_items`` so existing local DBs keep their rows.
    """

    __tablename__ = "practice_stock_items"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_profile_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("user_profiles.id"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    # timber | square_meter | linear_meter | quantitative | labour
    family: Mapped[str] = mapped_column(String(32), nullable=False, default="quantitative", index=True)
    category: Mapped[Optional[str]] = mapped_column(String(80), nullable=True, index=True)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    supplier_stock_code: Mapped[Optional[str]] = mapped_column(String(80), nullable=True)
    supplier_code: Mapped[Optional[str]] = mapped_column(String(80), nullable=True)
    stock_code: Mapped[Optional[str]] = mapped_column(String(80), nullable=True)
    max_length_mm: Mapped[Optional[Decimal]] = mapped_column(Numeric(18, 2), nullable=True)
    max_width_mm: Mapped[Optional[Decimal]] = mapped_column(Numeric(18, 2), nullable=True)
    thickness_mm: Mapped[Optional[Decimal]] = mapped_column(Numeric(18, 2), nullable=True)
    # Off: the jobcard adds the product as defined. On: ask for a cut size, and the optimizer may nest it.
    cut_and_edge: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # Timber and square meter. On: the optimizer keeps the entered orientation and draws a grain arrow.
    has_grain: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # Timber and square meter. Off: parts stay as entered. Has grain forces this off.
    allow_turn: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # Timber and square metre only. A local picture of the board or slab, shown under the nest.
    image_path: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    # whole | square_meter on timber and square metre. unit | meter on linear.
    price_basis: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    # Cutting labour for timber, square metre, and quantitative products.
    # [{labour_product_id, quantity, labour_name}] — quantity is per sheet.
    linked_labour: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)
    cost_price: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, default=Decimal("0.00"))
    markup_percent: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2), nullable=True)
    retail_price: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, default=Decimal("0.00"))
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow
    )


class PracticeStaff(Base):
    """Person on the books — wages, later payslips and biometric clock-in."""

    __tablename__ = "practice_staff"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_profile_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("user_profiles.id"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    known_as: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    job_title: Mapped[Optional[str]] = mapped_column(String(160), nullable=True)
    id_number: Mapped[Optional[str]] = mapped_column(String(40), nullable=True)
    born_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    phone: Mapped[Optional[str]] = mapped_column(String(80), nullable=True)
    email: Mapped[Optional[str]] = mapped_column(String(300), nullable=True)
    address_line1: Mapped[Optional[str]] = mapped_column(String(300), nullable=True)
    address_line2: Mapped[Optional[str]] = mapped_column(String(300), nullable=True)
    city: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    postal_code: Mapped[Optional[str]] = mapped_column(String(40), nullable=True)
    country: Mapped[Optional[str]] = mapped_column(String(120), nullable=True, default="South Africa")
    bank_name: Mapped[Optional[str]] = mapped_column(String(160), nullable=True)
    bank_account_name: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    bank_account_number: Mapped[Optional[str]] = mapped_column(String(40), nullable=True)
    bank_branch_code: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    wage_amount: Mapped[Optional[Decimal]] = mapped_column(Numeric(18, 2), nullable=True)
    wage_period: Mapped[str] = mapped_column(String(20), nullable=False, default="week")
    default_ledger_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("practice_ledgers.id"), nullable=True, index=True
    )
    photo_path: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow
    )


class PracticeWage(Base):
    """Wage paid to staff against a project file.

    ``amount`` is the net paid. Per-day staff store ``days`` × snapshotted
    ``rate_amount``; ``additions`` (favours, boosts) add on and
    ``deductions`` come off. ``notes`` are kept for later HR reporting.
    ``rate_amount`` / ``rate_period`` are frozen at save time so a later
    staff-card increase never rewrites the books.
    """

    __tablename__ = "practice_wages"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_profile_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("user_profiles.id"), nullable=False, index=True
    )
    project_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("practice_projects.id"), nullable=False, index=True
    )
    staff_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("practice_staff.id"), nullable=False, index=True
    )
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False)
    days: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 2), nullable=True)
    rate_amount: Mapped[Optional[Decimal]] = mapped_column(Numeric(18, 2), nullable=True)
    rate_period: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    deductions: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)
    additions: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)
    # wage = days × rate (or period amount). commission = manual override (profit split).
    kind: Mapped[str] = mapped_column(String(20), nullable=False, default="wage")
    override_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    ledger_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("practice_ledgers.id"), nullable=True, index=True
    )
    occurred_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    is_refund: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # Who is owed the money back. Can differ from staff_id, who still earned the wage.
    refund_staff_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("practice_staff.id"), nullable=True, index=True
    )
    refund_paid: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    refund_paid_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class PracticeStaffLoan(Base):
    """Money lent to a staff member. Kept off wages and off project expenses."""

    __tablename__ = "practice_staff_loans"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_profile_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("user_profiles.id"), nullable=False, index=True
    )
    staff_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("practice_staff.id"), nullable=False, index=True
    )
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False)
    # out = lent to the staff member. in = paid back. Existing rows are out.
    direction: Mapped[str] = mapped_column(String(20), nullable=False, default="out")
    occurred_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class PracticeStaffWageHistory(Base):
    """Dated wage rate changes on a staff card — HR paper trail."""

    __tablename__ = "practice_staff_wage_history"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_profile_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("user_profiles.id"), nullable=False, index=True
    )
    staff_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("practice_staff.id"), nullable=False, index=True
    )
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False)
    period: Mapped[str] = mapped_column(String(20), nullable=False, default="week")
    previous_amount: Mapped[Optional[Decimal]] = mapped_column(Numeric(18, 2), nullable=True)
    previous_period: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    kind: Mapped[str] = mapped_column(String(20), nullable=False, default="start")
    effective_on: Mapped[date] = mapped_column(Date, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class PracticeStaffHrNote(Base):
    """HR folder on a staff card: warnings, reviews, meetings, and general notes.

    ``category`` is a stable code so a later HR report can filter these notes.
    """

    __tablename__ = "practice_staff_hr_notes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_profile_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("user_profiles.id"), nullable=False, index=True
    )
    staff_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("practice_staff.id"), nullable=False, index=True
    )
    category: Mapped[str] = mapped_column(String(30), nullable=False, index=True)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    occurred_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class PracticeEntry(Base):
    """Dated paper trail on a project file. Every +Add lands here."""

    __tablename__ = "practice_entries"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_profile_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("user_profiles.id"), nullable=False, index=True
    )
    project_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("practice_projects.id"), nullable=False, index=True
    )
    entry_type: Mapped[str] = mapped_column(String(30), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(240), nullable=False)
    body: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    amount: Mapped[Optional[Decimal]] = mapped_column(Numeric(18, 2), nullable=True)
    document_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("practice_documents.id"), nullable=True
    )
    # Payment allocations: [invoice_id, ...] — document_id stays the first for older rows
    document_ids: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)
    ledger_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("practice_ledgers.id"), nullable=True, index=True
    )
    expense_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("practice_expenses.id"), nullable=True
    )
    # Staff half of a split expense. expense_id stays the company half. One trail line lists both.
    paired_expense_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("practice_expenses.id"), nullable=True
    )
    wage_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("practice_wages.id"), nullable=True
    )
    travel_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("practice_travels.id"), nullable=True
    )
    costing_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("practice_costing_sheets.id"), nullable=True, index=True
    )
    occurred_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True, index=True)
    occurred_time: Mapped[Optional[str]] = mapped_column(String(8), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, index=True)

    project: Mapped["PracticeProject"] = relationship(back_populates="entries")


class PracticeCostingSheet(Base):
    """Raw project costing, worked out before the quote."""

    __tablename__ = "practice_costing_sheets"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_profile_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("user_profiles.id"), nullable=False, index=True
    )
    project_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("practice_projects.id"), nullable=False, index=True
    )
    number: Mapped[str] = mapped_column(String(40), nullable=False)
    title: Mapped[str] = mapped_column(String(240), nullable=False, default="Project costing")
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    occurred_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow
    )

    project: Mapped["PracticeProject"] = relationship()
    lines: Mapped[list["PracticeCostingLine"]] = relationship(
        back_populates="sheet",
        cascade="all, delete-orphan",
        order_by="PracticeCostingLine.sort_order",
    )


class PracticeCostingLine(Base):
    """One costing row. Total and profit are calculated, not stored."""

    __tablename__ = "practice_costing_lines"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    sheet_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("practice_costing_sheets.id"), nullable=False, index=True
    )
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    line_type: Mapped[str] = mapped_column(String(40), nullable=False, default="Material")
    description: Mapped[str] = mapped_column(String(2000), nullable=False, default="")
    quantity: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, default=Decimal("1.00"))
    rate: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, default=Decimal("0.00"))
    markup_percent: Mapped[Decimal] = mapped_column(Numeric(8, 2), nullable=False, default=Decimal("0.00"))
    # True: this line sits with the other lines of its type. False: the user placed it.
    auto_group: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    # custom: type the labour rate. project: the rate is the cost of the other lines.
    rate_mode: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    group_label: Mapped[Optional[str]] = mapped_column(String(80), nullable=True)
    job_id: Mapped[Optional[int]] = mapped_column(Integer, nullable=True, index=True)
    job_number: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)

    sheet: Mapped["PracticeCostingSheet"] = relationship(back_populates="lines")


class PracticeProjectBudgetLine(Base):
    """One budget line. Cost lines are quantity × value. Income lines are a single value."""

    __tablename__ = "practice_project_budget_lines"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_profile_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("user_profiles.id"), nullable=False, index=True
    )
    project_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("practice_projects.id"), nullable=False, index=True
    )
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    description: Mapped[str] = mapped_column(String(240), nullable=False, default="")
    quantity: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, default=Decimal("1.00"))
    value: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, default=Decimal("0.00"))
    # Sublines store the heading text here. A heading row leaves this empty.
    group_label: Mapped[Optional[str]] = mapped_column(String(80), nullable=True)
    # A heading is the parent. Its quantity and value are not part of the total.
    is_heading: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # cost: projected cost. income: the income plan, including variance orders.
    section: Mapped[str] = mapped_column(String(16), nullable=False, default="cost")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class PracticeProjectRawCostLine(Base):
    """One raw-cost row. A heading holds sublines. Money is calculated, not stored."""

    __tablename__ = "practice_project_raw_cost_lines"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_profile_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("user_profiles.id"), nullable=False, index=True
    )
    project_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("practice_projects.id"), nullable=False, index=True
    )
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    description: Mapped[str] = mapped_column(String(240), nullable=False, default="")
    # Sublines store the heading text here. A heading row leaves this empty.
    group_label: Mapped[Optional[str]] = mapped_column(String(80), nullable=True)
    is_heading: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # Price for one. Total cost is this times quantity.
    supplier_cost: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, default=Decimal("0.00"))
    quantity: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, default=Decimal("1.00"))
    markup_percent: Mapped[Decimal] = mapped_column(Numeric(8, 2), nullable=False, default=Decimal("0.00"))
    # materials: supplier cost times quantity, then markup added on top.
    # share: labour or consumables, a percent of the materials cost, not added on top.
    section: Mapped[str] = mapped_column(String(16), nullable=False, default="materials")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class PracticeProjectBudget(Base):
    """Legacy quoted-income choice. Income lines on the sheet replace it once they are saved."""

    __tablename__ = "practice_project_budgets"
    __table_args__ = (UniqueConstraint("user_profile_id", "project_id", name="uq_practice_project_budget"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_profile_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("user_profiles.id"), nullable=False, index=True
    )
    project_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("practice_projects.id"), nullable=False, index=True
    )
    # quotes: sum the quotes on the project file. manual: use quoted_amount.
    income_source: Mapped[str] = mapped_column(String(16), nullable=False, default="quotes")
    quoted_amount: Mapped[Optional[Decimal]] = mapped_column(Numeric(18, 2), nullable=True)


class PracticeAdminFolder(Base):
    """A folder in the Work Flow admin filing cabinet. Folders can contain folders."""

    __tablename__ = "practice_admin_folders"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_profile_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("user_profiles.id"), nullable=False, index=True
    )
    parent_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("practice_admin_folders.id"), nullable=True, index=True
    )
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class PracticeAdminDocument(Base):
    """A labelled file kept in the admin cabinet. It does not post to a project or a ledger."""

    __tablename__ = "practice_admin_documents"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_profile_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("user_profiles.id"), nullable=False, index=True
    )
    folder_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("practice_admin_folders.id"), nullable=True, index=True
    )
    label: Mapped[str] = mapped_column(String(160), nullable=False)
    original_filename: Mapped[str] = mapped_column(String(240), nullable=False)
    stored_path: Mapped[str] = mapped_column(String(400), nullable=False)
    content_type: Mapped[str] = mapped_column(String(120), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
