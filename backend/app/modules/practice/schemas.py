from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class PracticeLedgerCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    type: str = Field(pattern="^(income|expense)$")


class PracticeLedgerUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    type: Optional[str] = Field(default=None, pattern="^(income|expense)$")
    is_archived: Optional[bool] = None


class PracticeLedgerOut(ORMModel):
    id: int
    name: str
    type: str
    is_archived: bool
    sort_order: int
    created_at: datetime


class PartyCreate(BaseModel):
    kind: str = Field(pattern="^(client|supplier)$")
    party_type: str = "individual"
    name: str = Field(min_length=1, max_length=200)
    trading_name: Optional[str] = None
    contact_name: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    address_line1: Optional[str] = None
    address_line2: Optional[str] = None
    city: Optional[str] = None
    postal_code: Optional[str] = None
    country: Optional[str] = "South Africa"
    tax_number: Optional[str] = None
    vat_number: Optional[str] = None
    business_registration_number: Optional[str] = None
    notes: Optional[str] = None
    invoice_prefix_override: bool = False
    invoice_prefix: Optional[str] = None


class PartyUpdate(BaseModel):
    party_type: Optional[str] = None
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    trading_name: Optional[str] = None
    contact_name: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    address_line1: Optional[str] = None
    address_line2: Optional[str] = None
    city: Optional[str] = None
    postal_code: Optional[str] = None
    country: Optional[str] = None
    tax_number: Optional[str] = None
    vat_number: Optional[str] = None
    business_registration_number: Optional[str] = None
    notes: Optional[str] = None
    is_archived: Optional[bool] = None
    invoice_prefix_override: Optional[bool] = None
    invoice_prefix: Optional[str] = None


class PartyOut(ORMModel):
    id: int
    kind: str
    party_type: str = "individual"
    name: str
    trading_name: Optional[str] = None
    contact_name: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    address_line1: Optional[str] = None
    address_line2: Optional[str] = None
    city: Optional[str] = None
    postal_code: Optional[str] = None
    country: Optional[str] = None
    tax_number: Optional[str] = None
    vat_number: Optional[str] = None
    business_registration_number: Optional[str] = None
    notes: Optional[str] = None
    has_logo: bool = False
    invoice_prefix_override: bool = False
    invoice_prefix: Optional[str] = None
    is_archived: bool
    created_at: datetime
    updated_at: datetime


class ProjectChecklistItem(BaseModel):
    id: str = ""
    text: str = ""
    done: bool = False


class ProjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=240)
    reference: Optional[str] = None
    client_id: Optional[int] = None
    status: str = "open"
    started_on: Optional[date] = None
    due_on: Optional[date] = None
    summary: Optional[str] = None
    checklist: list[ProjectChecklistItem] = Field(default_factory=list)


class ProjectUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=240)
    reference: Optional[str] = None
    client_id: Optional[int] = None
    group_id: Optional[int] = None
    status: Optional[str] = None
    started_on: Optional[date] = None
    due_on: Optional[date] = None
    summary: Optional[str] = None
    checklist: Optional[list[ProjectChecklistItem]] = None
    is_archived: Optional[bool] = None


class ProjectMerge(BaseModel):
    keep_id: int
    merge_ids: list[int] = Field(min_length=1)


class ProjectGroupCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)


class ProjectGroupUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=120)


class ProjectGroupOut(ORMModel):
    id: int
    name: str
    created_at: datetime


class EntryCreate(BaseModel):
    entry_type: str = "note"
    title: str = Field(min_length=1, max_length=240)
    body: Optional[str] = None
    amount: Optional[Decimal] = None
    document_id: Optional[int] = None
    document_ids: Optional[list[int]] = None
    ledger_id: Optional[int] = None
    occurred_on: Optional[date] = None
    occurred_time: Optional[str] = None


class EntryUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=240)
    body: Optional[str] = None
    amount: Optional[Decimal] = None
    document_id: Optional[int] = None
    document_ids: Optional[list[int]] = None
    ledger_id: Optional[int] = None
    occurred_on: Optional[date] = None
    occurred_time: Optional[str] = None


class EntryOut(ORMModel):
    id: int
    project_id: int
    entry_type: str
    title: str
    body: Optional[str] = None
    amount: Optional[Decimal] = None
    document_id: Optional[int] = None
    document_ids: Optional[list[int]] = None
    ledger_id: Optional[int] = None
    expense_id: Optional[int] = None
    paired_expense_id: Optional[int] = None
    wage_id: Optional[int] = None
    travel_id: Optional[int] = None
    occurred_on: Optional[date] = None
    occurred_time: Optional[str] = None
    costing_id: Optional[int] = None
    created_at: datetime


class ProjectSummaryOut(BaseModel):
    """List row. The open project loads the paper trail."""

    id: int
    name: str
    reference: Optional[str] = None
    client_name: Optional[str] = None
    status: str
    is_archived: bool
    updated_at: datetime


class ProjectOut(ORMModel):
    id: int
    client_id: Optional[int] = None
    client_name: Optional[str] = None
    group_id: Optional[int] = None
    name: str
    reference: Optional[str] = None
    status: str
    started_on: Optional[date] = None
    due_on: Optional[date] = None
    summary: Optional[str] = None
    checklist: list[ProjectChecklistItem] = Field(default_factory=list)
    is_archived: bool
    entry_count: int = 0
    created_at: datetime
    updated_at: datetime


class ProjectDetailOut(ProjectOut):
    entries: list[EntryOut] = Field(default_factory=list)


class PracticeStatusOut(BaseModel):
    module: str
    version: str
    client_count: int
    supplier_count: int
    staff_count: int = 0
    product_count: int = 0
    project_count: int
    open_project_count: int
    entry_count: int
    quote_count: int = 0
    invoice_count: int = 0


class WorkflowYearOption(BaseModel):
    fy_start_year: int
    label: str
    date_from: date
    date_to: date
    is_current: bool
    has_data: bool


class WorkflowCalendarYear(BaseModel):
    """January–December year chip for the By project report."""

    year: int
    label: str
    is_current: bool


class WorkflowOverviewPoint(BaseModel):
    month_index: int
    month: str
    month_name: str
    label: str
    quotes: Decimal = Decimal("0")
    invoices: Decimal = Decimal("0")
    expenses: Decimal = Decimal("0")
    wages: Decimal = Decimal("0")
    payments: Decimal = Decimal("0")


class WorkflowOverviewOut(BaseModel):
    currency: str
    fy_start_month: int
    primary_fy_start_year: int
    primary_label: str
    available_years: list[WorkflowYearOption] = Field(default_factory=list)
    months: list[WorkflowOverviewPoint]
    months_count: int = 12
    totals: StatementTotals


class WorkflowReportLine(BaseModel):
    id: int
    kind: str
    occurred_on: Optional[date] = None
    number: Optional[str] = None
    title: str
    client_name: Optional[str] = None
    project_id: Optional[int] = None
    project_name: Optional[str] = None
    document_id: Optional[int] = None
    status: Optional[str] = None
    amount: Decimal
    amount_paid: Decimal = Decimal("0")
    balance: Decimal = Decimal("0")


class WorkflowLedgerLine(BaseModel):
    ledger_id: Optional[int] = None
    name: str
    type: str
    amount: Decimal
    count: int = 0
    is_archived: bool = False


class WorkflowPLLine(BaseModel):
    ledger_id: Optional[int] = None
    ledger_name: str
    amount: Decimal
    count: int = 0


class WorkflowPLOut(BaseModel):
    income: list[WorkflowPLLine] = Field(default_factory=list)
    expenses: list[WorkflowPLLine] = Field(default_factory=list)
    income_total: Decimal = Decimal("0.00")
    expense_total: Decimal = Decimal("0.00")
    net: Decimal = Decimal("0.00")


class WorkflowProjectCol(BaseModel):
    project_id: Optional[int] = None
    name: str


class WorkflowProjectLedgerRow(BaseModel):
    ledger_id: Optional[int] = None
    ledger_name: str
    ledger_type: str
    amounts: list[Decimal] = Field(default_factory=list)
    total: Decimal = Decimal("0.00")


class WorkflowProjectPLOut(BaseModel):
    """Profit and loss with projects as columns and Work Flow ledgers as rows."""

    projects: list[WorkflowProjectCol] = Field(default_factory=list)
    income_rows: list[WorkflowProjectLedgerRow] = Field(default_factory=list)
    expense_rows: list[WorkflowProjectLedgerRow] = Field(default_factory=list)
    income_totals: list[Decimal] = Field(default_factory=list)
    expense_totals: list[Decimal] = Field(default_factory=list)
    net_totals: list[Decimal] = Field(default_factory=list)
    total_income: Decimal = Decimal("0.00")
    total_expenses: Decimal = Decimal("0.00")
    total_net: Decimal = Decimal("0.00")


class WorkflowMonthCol(BaseModel):
    """One month column in the Work Flow profit and loss (always 12, left to right)."""

    month_index: int
    month: str
    month_name: str
    label: str


class WorkflowMonthLedgerRow(BaseModel):
    ledger_id: Optional[int] = None
    ledger_name: str
    ledger_type: str
    amounts: list[Decimal] = Field(default_factory=list)
    total: Decimal = Decimal("0.00")


class WorkflowMonthPLOut(BaseModel):
    """Profit and loss with financial-year months as columns and Work Flow ledgers as rows."""

    months: list[WorkflowMonthCol] = Field(default_factory=list)
    income_rows: list[WorkflowMonthLedgerRow] = Field(default_factory=list)
    expense_rows: list[WorkflowMonthLedgerRow] = Field(default_factory=list)
    month_income_totals: list[Decimal] = Field(default_factory=list)
    month_expense_totals: list[Decimal] = Field(default_factory=list)
    month_net_totals: list[Decimal] = Field(default_factory=list)
    total_income: Decimal = Decimal("0.00")
    total_expenses: Decimal = Decimal("0.00")
    net_result: Decimal = Decimal("0.00")


class WorkflowSupplierRow(BaseModel):
    supplier_id: Optional[int] = None
    supplier_name: str
    blank: bool = False
    amounts: list[Decimal] = Field(default_factory=list)
    total: Decimal = Decimal("0.00")


class WorkflowSupplierSpendOut(BaseModel):
    """Expenses for one financial year, suppliers as rows and the profit-and-loss months as columns."""

    months: list[WorkflowMonthCol] = Field(default_factory=list)
    rows: list[WorkflowSupplierRow] = Field(default_factory=list)
    month_totals: list[Decimal] = Field(default_factory=list)
    total: Decimal = Decimal("0.00")


class WorkflowPlDetailLine(BaseModel):
    """One capture that was added into a profit and loss ledger cell."""

    kind: str
    id: int
    occurred_on: Optional[date] = None
    number: Optional[str] = None
    title: str
    project_id: Optional[int] = None
    project_name: Optional[str] = None
    document_id: Optional[int] = None
    amount: Decimal


class WorkflowPlDetailOut(BaseModel):
    ledger_id: Optional[int] = None
    ledger_name: str
    ledger_type: str
    month: str
    month_label: str
    currency: str
    amount: Decimal = Decimal("0.00")
    lines: list[WorkflowPlDetailLine] = Field(default_factory=list)


class WorkflowReportOut(BaseModel):
    currency: str
    fy_start_month: int
    primary_fy_start_year: int
    primary_label: str
    date_from: date
    date_to: date
    available_years: list[WorkflowYearOption] = Field(default_factory=list)
    calendar_year: int = 0
    calendar_label: str = ""
    available_calendar_years: list[WorkflowCalendarYear] = Field(default_factory=list)
    quotes: list[WorkflowReportLine] = Field(default_factory=list)
    invoices: list[WorkflowReportLine] = Field(default_factory=list)
    payments: list[WorkflowReportLine] = Field(default_factory=list)
    expenses: list[WorkflowReportLine] = Field(default_factory=list)
    wages: list[WorkflowReportLine] = Field(default_factory=list)
    ledgers: list[WorkflowLedgerLine] = Field(default_factory=list)
    totals: StatementTotals
    pl: WorkflowPLOut = Field(default_factory=WorkflowPLOut)
    month_pl: WorkflowMonthPLOut = Field(default_factory=WorkflowMonthPLOut)
    project_pl: WorkflowProjectPLOut = Field(default_factory=WorkflowProjectPLOut)
    supplier_spend: WorkflowSupplierSpendOut = Field(default_factory=WorkflowSupplierSpendOut)


class FeatureFlagsOut(BaseModel):
    ledger_flow_enabled: bool
    work_flow_enabled: bool
    cabinet_flow_enabled: bool
    stone_flow_enabled: bool


class FeatureFlagsUpdate(BaseModel):
    ledger_flow_enabled: Optional[bool] = None
    work_flow_enabled: Optional[bool] = None
    cabinet_flow_enabled: Optional[bool] = None
    stone_flow_enabled: Optional[bool] = None


class DocumentLineIn(BaseModel):
    item: str = ""
    description: str = ""
    quantity: Decimal = Decimal("1")
    unit_price: Decimal = Decimal("0")


class DocumentLineOut(ORMModel):
    id: int
    item: str = ""
    description: str
    quantity: Decimal
    unit_price: Decimal
    amount: Decimal
    sort_order: int


class AddressCard(BaseModel):
    name: Optional[str] = None
    trading_name: Optional[str] = None
    contact_name: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    address_line1: Optional[str] = None
    address_line2: Optional[str] = None
    city: Optional[str] = None
    postal_code: Optional[str] = None
    country: Optional[str] = None
    tax_number: Optional[str] = None
    vat_number: Optional[str] = None
    business_registration_number: Optional[str] = None
    notes: Optional[str] = None
    profile_type: Optional[str] = None
    party_type: Optional[str] = None


class DocumentCreate(BaseModel):
    kind: str = Field(pattern="^(quote|invoice|rfq)$")
    title: str = Field(min_length=1, max_length=240)
    amount: Optional[Decimal] = None
    issued_on: Optional[date] = None
    due_on: Optional[date] = None
    party_id: Optional[int] = None
    project_id: Optional[int] = None
    income_ledger_id: Optional[int] = None
    source_quote_id: Optional[int] = None
    notes: Optional[str] = None
    notes_json: Optional[list] = None
    status: str = "draft"
    lines: list[DocumentLineIn] = Field(default_factory=list)


class DocumentUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=240)
    amount: Optional[Decimal] = None
    issued_on: Optional[date] = None
    due_on: Optional[date] = None
    party_id: Optional[int] = None
    project_id: Optional[int] = None
    income_ledger_id: Optional[int] = None
    notes: Optional[str] = None
    notes_json: Optional[list] = None
    status: Optional[str] = None
    is_archived: Optional[bool] = None
    lines: Optional[list[DocumentLineIn]] = None


class InvoiceFromQuote(BaseModel):
    income_ledger_id: int
    issued_on: Optional[date] = None
    due_on: Optional[date] = None
    notes: Optional[str] = None


class InvoicePaymentReceived(BaseModel):
    amount: Optional[Decimal] = None
    occurred_on: Optional[date] = None
    method: Optional[str] = None
    note: Optional[str] = None


class CreditNoteIn(BaseModel):
    reason: str = Field(min_length=1, max_length=500)


class DocumentReceiptOut(BaseModel):
    occurred_on: Optional[date] = None
    amount: Decimal


class DocumentBatchIn(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=50)


class DocumentSummaryOut(BaseModel):
    """List row. The open document loads lines and the rest."""

    id: int
    kind: str
    number: str
    title: str
    amount: Decimal
    amount_paid: Decimal = Decimal("0")
    balance: Decimal = Decimal("0")
    status: str
    party_name: Optional[str] = None
    issued_on: Optional[date] = None
    is_archived: bool
    updated_at: datetime


class DocumentOut(ORMModel):
    id: int
    kind: str
    number: str
    title: str
    amount: Decimal
    amount_paid: Decimal = Decimal("0")
    balance: Decimal = Decimal("0")
    receipts: list[DocumentReceiptOut] = Field(default_factory=list)
    issued_on: Optional[date] = None
    due_on: Optional[date] = None
    party_id: Optional[int] = None
    party_name: Optional[str] = None
    project_id: Optional[int] = None
    project_name: Optional[str] = None
    income_ledger_id: Optional[int] = None
    income_ledger_name: Optional[str] = None
    source_quote_id: Optional[int] = None
    source_quote_number: Optional[str] = None
    status: str
    credit_reason: Optional[str] = None
    notes: Optional[str] = None
    notes_json: Optional[list] = None
    vat_enabled: bool = False
    vat_rate: Decimal = Decimal("15")
    subtotal: Decimal = Decimal("0")
    vat_amount: Decimal = Decimal("0")
    issuer: Optional[AddressCard] = None
    client: Optional[AddressCard] = None
    bank: Optional[dict] = None
    disclaimer: Optional[str] = None
    has_logo: bool = False
    lines: list[DocumentLineOut] = Field(default_factory=list)
    is_archived: bool
    created_at: datetime
    updated_at: datetime


class NoteImageOut(BaseModel):
    path: str
    filename: str


class DocumentPreviewPage(BaseModel):
    index: int
    data_url: str


class DocumentPreviewOut(BaseModel):
    kind: str
    number: str
    title: str
    page_count: int
    pages: list[DocumentPreviewPage] = Field(default_factory=list)


class DocumentPrepareOut(BaseModel):
    kind: str
    number: str
    currency: str = "ZAR"
    suggested_title: str
    issued_on: Optional[date] = None
    issuer: AddressCard
    client: Optional[AddressCard] = None
    party_id: Optional[int] = None
    project_id: Optional[int] = None
    project_name: Optional[str] = None
    default_income_ledger_id: Optional[int] = None
    default_income_ledger_name: Optional[str] = None
    vat_enabled: bool = False
    vat_rate: Decimal = Decimal("15")
    has_logo: bool = False
    bank: Optional[dict] = None
    disclaimer: Optional[str] = None


class TemplateOut(BaseModel):
    kind: str
    number_code: str
    number_prefix: str
    number_width: int
    number_next: int
    bank_name: Optional[str] = None
    bank_account_name: Optional[str] = None
    bank_account_number: Optional[str] = None
    bank_branch_code: Optional[str] = None
    bank_extra: Optional[str] = None
    disclaimer: Optional[str] = None


class TemplateUpdate(BaseModel):
    number_code: Optional[str] = None
    bank_name: Optional[str] = None
    bank_account_name: Optional[str] = None
    bank_account_number: Optional[str] = None
    bank_branch_code: Optional[str] = None
    bank_extra: Optional[str] = None
    disclaimer: Optional[str] = None


class VatUpdate(BaseModel):
    vat_enabled: bool
    vat_rate: Optional[Decimal] = None


class IssuerDetails(BaseModel):
    name: Optional[str] = None
    trading_name: Optional[str] = None
    contact_name: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    address_line1: Optional[str] = None
    address_line2: Optional[str] = None
    city: Optional[str] = None
    postal_code: Optional[str] = None
    country: Optional[str] = "South Africa"
    tax_number: Optional[str] = None
    vat_number: Optional[str] = None
    business_registration_number: Optional[str] = None


class IssuerUpdate(BaseModel):
    use_profile_data: bool = False
    details: Optional[IssuerDetails] = None


class BrandingOut(BaseModel):
    has_logo: bool
    logo_source: Optional[str] = None  # practice | profile
    use_profile_issuer: bool = False
    issuer: IssuerDetails
    profile_issuer: IssuerDetails
    vat_enabled: bool = False
    vat_rate: Decimal = Decimal("15")
    quotes: TemplateOut
    invoices: TemplateOut


class ExpenseSplitCreate(BaseModel):
    """One paper-trail charge booked as a company share and a staff refund share."""

    project_id: int
    description: str = Field(min_length=1, max_length=220)
    incurred_on: Optional[date] = None
    supplier_id: Optional[int] = None
    vendor_name: Optional[str] = None
    company_amount: Decimal
    company_ledger_id: int
    staff_amount: Decimal
    staff_ledger_id: int
    staff_id: int


class ExpenseCreate(BaseModel):
    project_id: int
    ledger_id: int
    description: str = Field(min_length=1, max_length=240)
    amount: Optional[Decimal] = None
    quantity: Decimal = Decimal("1")
    unit_amount: Optional[Decimal] = None
    incurred_on: Optional[date] = None
    supplier_id: Optional[int] = None
    vendor_name: Optional[str] = None
    notes: Optional[str] = None
    is_refund: bool = False
    staff_id: Optional[int] = None


class ExpenseUpdate(BaseModel):
    ledger_id: Optional[int] = None
    description: Optional[str] = Field(default=None, min_length=1, max_length=240)
    amount: Optional[Decimal] = None
    quantity: Optional[Decimal] = None
    unit_amount: Optional[Decimal] = None
    incurred_on: Optional[date] = None
    supplier_id: Optional[int] = None
    vendor_name: Optional[str] = None
    notes: Optional[str] = None
    is_refund: Optional[bool] = None
    staff_id: Optional[int] = None
    refund_paid: Optional[bool] = None
    refund_paid_on: Optional[date] = None


class ExpenseOut(ORMModel):
    id: int
    project_id: int
    project_name: Optional[str] = None
    ledger_id: int
    ledger_name: Optional[str] = None
    supplier_id: Optional[int] = None
    supplier_name: Optional[str] = None
    description: str
    vendor_name: Optional[str] = None
    amount: Decimal
    quantity: Decimal = Decimal("1")
    unit_amount: Decimal = Decimal("0")
    incurred_on: Optional[date] = None
    notes: Optional[str] = None
    is_archived: bool
    is_refund: bool = False
    staff_id: Optional[int] = None
    staff_name: Optional[str] = None
    refund_paid: bool = False
    refund_paid_on: Optional[date] = None
    created_at: datetime


class TravelCreate(BaseModel):
    project_id: int
    staff_id: int
    ledger_id: int
    km: Decimal
    price_per_litre: Decimal
    amount: Decimal
    occurred_on: Optional[date] = None
    notes: Optional[str] = None
    is_refund: bool = False


class TravelUpdate(BaseModel):
    staff_id: Optional[int] = None
    ledger_id: Optional[int] = None
    km: Optional[Decimal] = None
    price_per_litre: Optional[Decimal] = None
    amount: Optional[Decimal] = None
    occurred_on: Optional[date] = None
    notes: Optional[str] = None
    is_refund: Optional[bool] = None
    refund_paid: Optional[bool] = None
    refund_paid_on: Optional[date] = None


class TravelOut(ORMModel):
    id: int
    project_id: int
    staff_id: int
    staff_name: Optional[str] = None
    ledger_id: int
    ledger_name: Optional[str] = None
    km: Decimal
    price_per_litre: Decimal
    amount: Decimal
    occurred_on: Optional[date] = None
    notes: Optional[str] = None
    is_refund: bool = False
    refund_paid: bool = False
    refund_paid_on: Optional[date] = None
    created_at: datetime


class ProductLabourLink(BaseModel):
    labour_product_id: int
    quantity: Decimal
    labour_name: Optional[str] = None


class ProductCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    family: str = "quantitative"
    category: Optional[str] = Field(default=None, max_length=80)
    description: Optional[str] = None
    supplier_stock_code: Optional[str] = None
    supplier_code: Optional[str] = None
    stock_code: Optional[str] = None
    max_length_mm: Optional[Decimal] = None
    max_width_mm: Optional[Decimal] = None
    thickness_mm: Optional[Decimal] = None
    cut_and_edge: bool = False
    has_grain: bool = False
    allow_turn: bool = True
    price_basis: Optional[str] = None
    linked_labour: Optional[list[ProductLabourLink]] = None
    cost_price: Decimal = Decimal("0")
    markup_percent: Optional[Decimal] = None
    retail_price: Decimal = Decimal("0")


class ProductUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    family: Optional[str] = None
    category: Optional[str] = Field(default=None, max_length=80)
    description: Optional[str] = None
    supplier_stock_code: Optional[str] = None
    supplier_code: Optional[str] = None
    stock_code: Optional[str] = None
    max_length_mm: Optional[Decimal] = None
    max_width_mm: Optional[Decimal] = None
    thickness_mm: Optional[Decimal] = None
    cut_and_edge: Optional[bool] = None
    has_grain: Optional[bool] = None
    allow_turn: Optional[bool] = None
    price_basis: Optional[str] = None
    linked_labour: Optional[list[ProductLabourLink]] = None
    cost_price: Optional[Decimal] = None
    markup_percent: Optional[Decimal] = None
    retail_price: Optional[Decimal] = None
    is_archived: Optional[bool] = None


class ProductOut(ORMModel):
    id: int
    name: str
    family: str = "quantitative"
    category: Optional[str] = None
    description: Optional[str] = None
    supplier_stock_code: Optional[str] = None
    supplier_code: Optional[str] = None
    stock_code: Optional[str] = None
    max_length_mm: Optional[Decimal] = None
    max_width_mm: Optional[Decimal] = None
    thickness_mm: Optional[Decimal] = None
    cut_and_edge: bool = False
    has_grain: bool = False
    allow_turn: bool = True
    has_image: bool = False
    price_basis: Optional[str] = None
    linked_labour: list[ProductLabourLink] = Field(default_factory=list)
    cost_price: Decimal
    markup_percent: Optional[Decimal] = None
    uses_default_markup: bool = False
    retail_price: Decimal
    is_archived: bool
    created_at: datetime
    updated_at: datetime

    @field_validator("linked_labour", mode="before")
    @classmethod
    def _links(cls, value):
        return value or []


class ProductMarkupDefaultsOut(BaseModel):
    timber: Optional[Decimal] = None
    square_meter: Optional[Decimal] = None
    linear_meter: Optional[Decimal] = None
    quantitative: Optional[Decimal] = None
    labour: Optional[Decimal] = None


class ProductMarkupDefaultUpdate(BaseModel):
    family: str
    markup_percent: Optional[Decimal] = None


class StaffCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    known_as: Optional[str] = None
    job_title: Optional[str] = None
    id_number: Optional[str] = None
    born_on: Optional[date] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    address_line1: Optional[str] = None
    address_line2: Optional[str] = None
    city: Optional[str] = None
    postal_code: Optional[str] = None
    country: Optional[str] = "South Africa"
    bank_name: Optional[str] = None
    bank_account_name: Optional[str] = None
    bank_account_number: Optional[str] = None
    bank_branch_code: Optional[str] = None
    wage_amount: Optional[Decimal] = None
    wage_period: Optional[str] = "week"
    wage_effective_on: Optional[date] = None
    default_ledger_id: Optional[int] = None
    notes: Optional[str] = None


class StaffUpdate(StaffCreate):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    is_archived: Optional[bool] = None


class StaffOut(ORMModel):
    id: int
    name: str
    known_as: Optional[str] = None
    job_title: Optional[str] = None
    id_number: Optional[str] = None
    born_on: Optional[date] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    address_line1: Optional[str] = None
    address_line2: Optional[str] = None
    city: Optional[str] = None
    postal_code: Optional[str] = None
    country: Optional[str] = None
    bank_name: Optional[str] = None
    bank_account_name: Optional[str] = None
    bank_account_number: Optional[str] = None
    bank_branch_code: Optional[str] = None
    wage_amount: Optional[Decimal] = None
    wage_period: str = "week"
    default_ledger_id: Optional[int] = None
    default_ledger_name: Optional[str] = None
    photo_path: Optional[str] = None
    has_photo: bool = False
    notes: Optional[str] = None
    is_archived: bool
    created_at: datetime
    updated_at: datetime


class StaffLoanCreate(BaseModel):
    amount: Decimal
    occurred_on: Optional[date] = None
    notes: Optional[str] = Field(default=None, max_length=500)
    direction: str = "out"


class StaffLoanUpdate(BaseModel):
    amount: Decimal
    occurred_on: Optional[date] = None
    notes: Optional[str] = Field(default=None, max_length=500)
    direction: str = "out"


class StaffLoanOut(ORMModel):
    id: int
    staff_id: int
    amount: Decimal
    direction: str = "out"
    occurred_on: Optional[date] = None
    notes: Optional[str] = None
    created_at: datetime


class StaffWageHistoryOut(ORMModel):
    id: int
    staff_id: int
    amount: Decimal
    period: str
    previous_amount: Optional[Decimal] = None
    previous_period: Optional[str] = None
    kind: str
    effective_on: date
    created_at: datetime


class StaffHrNoteCreate(BaseModel):
    category: str
    body: str = Field(min_length=1, max_length=8000)
    occurred_on: Optional[date] = None


class StaffHrNoteUpdate(BaseModel):
    category: str
    body: str = Field(min_length=1, max_length=8000)
    occurred_on: Optional[date] = None


class StaffHrNoteOut(ORMModel):
    id: int
    staff_id: int
    staff_name: Optional[str] = None
    category: str
    body: str
    occurred_on: Optional[date] = None
    created_at: datetime
    updated_at: datetime


class WageDeductionIn(BaseModel):
    description: str = ""
    amount: Decimal = Decimal("0")


class WageDeductionOut(BaseModel):
    description: str
    amount: Decimal


class WageCreate(BaseModel):
    project_id: int
    staff_id: int
    amount: Optional[Decimal] = None
    days: Optional[Decimal] = None
    kind: Optional[str] = "wage"
    override_reason: Optional[str] = None
    ledger_id: Optional[int] = None
    occurred_on: Optional[date] = None
    notes: Optional[str] = None
    deductions: list[WageDeductionIn] = Field(default_factory=list)
    additions: list[WageDeductionIn] = Field(default_factory=list)
    is_refund: bool = False
    refund_staff_id: Optional[int] = None


class WageUpdate(BaseModel):
    staff_id: Optional[int] = None
    amount: Optional[Decimal] = None
    days: Optional[Decimal] = None
    kind: Optional[str] = None
    override_reason: Optional[str] = None
    ledger_id: Optional[int] = None
    occurred_on: Optional[date] = None
    notes: Optional[str] = None
    deductions: Optional[list[WageDeductionIn]] = None
    additions: Optional[list[WageDeductionIn]] = None
    is_refund: Optional[bool] = None
    refund_staff_id: Optional[int] = None
    refund_paid: Optional[bool] = None
    refund_paid_on: Optional[date] = None


class WageOut(ORMModel):
    id: int
    project_id: int
    project_name: Optional[str] = None
    staff_id: int
    staff_name: Optional[str] = None
    amount: Decimal
    days: Optional[Decimal] = None
    rate_amount: Optional[Decimal] = None
    rate_period: Optional[str] = None
    kind: str = "wage"
    override_reason: Optional[str] = None
    ledger_id: Optional[int] = None
    ledger_name: Optional[str] = None
    deductions: list[WageDeductionOut] = Field(default_factory=list)
    additions: list[WageDeductionOut] = Field(default_factory=list)
    occurred_on: Optional[date] = None
    notes: Optional[str] = None
    is_refund: bool = False
    refund_staff_id: Optional[int] = None
    refund_staff_name: Optional[str] = None
    refund_paid: bool = False
    refund_paid_on: Optional[date] = None
    created_at: datetime


class StaffRefundOut(BaseModel):
    source: str
    id: int
    project_id: int
    project_name: Optional[str] = None
    staff_id: Optional[int] = None
    staff_name: Optional[str] = None
    label: str
    amount: Decimal
    occurred_on: Optional[date] = None
    refund_paid: bool = False
    refund_paid_on: Optional[date] = None


class SupplierSpendTotals(BaseModel):
    spent: Decimal = Decimal("0")
    count: int = 0


class StaffStatementOut(BaseModel):
    staff: StaffOut
    wages: list[WageOut] = Field(default_factory=list)
    loans: list[StaffLoanOut] = Field(default_factory=list)
    wage_history: list[StaffWageHistoryOut] = Field(default_factory=list)
    refunds: list[StaffRefundOut] = Field(default_factory=list)
    totals: SupplierSpendTotals


class SupplierStatementOut(BaseModel):
    party: PartyOut
    expenses: list[ExpenseOut] = Field(default_factory=list)
    totals: SupplierSpendTotals


class ClientStatementAllocation(BaseModel):
    invoice_id: int
    invoice_number: str
    amount: Decimal


class ClientStatementInvoice(BaseModel):
    id: int
    number: str
    title: str
    issued_on: Optional[date] = None
    project_id: Optional[int] = None
    project_name: Optional[str] = None
    status: str
    cancelled: bool = False
    marked_paid: bool = False
    amount: Decimal
    amount_paid: Decimal
    balance: Decimal


class ClientStatementPayment(BaseModel):
    id: int
    occurred_on: Optional[date] = None
    title: str
    note: Optional[str] = None
    project_id: Optional[int] = None
    project_name: Optional[str] = None
    amount: Decimal
    allocations: list[ClientStatementAllocation] = Field(default_factory=list)
    elsewhere: Decimal = Decimal("0")


class ClientStatementTotals(BaseModel):
    invoiced: Decimal = Decimal("0")
    paid: Decimal = Decimal("0")
    balance: Decimal = Decimal("0")
    invoice_count: int = 0
    payment_count: int = 0


class ClientStatementOut(BaseModel):
    client_id: int
    client_name: str
    opened_on: Optional[date] = None
    closed_on: Optional[date] = None
    invoices: list[ClientStatementInvoice] = Field(default_factory=list)
    payments: list[ClientStatementPayment] = Field(default_factory=list)
    totals: ClientStatementTotals


class StatementTotals(BaseModel):
    quotes: Decimal
    invoices: Decimal
    expenses: Decimal
    net: Decimal
    payments: Decimal = Decimal("0")
    wages: Decimal = Decimal("0")


class ProjectStatementOut(BaseModel):
    project: ProjectOut
    notes: list[EntryOut]
    quotes: list[DocumentOut]
    invoices: list[DocumentOut]
    expenses: list[ExpenseOut]
    payments: list[EntryOut] = Field(default_factory=list)
    wages: list[WageOut] = Field(default_factory=list)
    travels: list[TravelOut] = Field(default_factory=list)
    totals: StatementTotals
    currency: str = "ZAR"
    has_logo: bool = False


class CostingLineIn(BaseModel):
    line_type: str = Field(default="Material", max_length=40)
    description: str = Field(default="", max_length=2000)
    quantity: Decimal = Decimal("1")
    rate: Decimal = Decimal("0")
    markup_percent: Decimal = Decimal("0")
    auto_group: bool = True
    rate_mode: Optional[str] = Field(default=None, max_length=20)
    group_label: Optional[str] = Field(default=None, max_length=80)
    job_id: Optional[int] = None
    job_number: Optional[str] = Field(default=None, max_length=20)


class CostingCreate(BaseModel):
    title: Optional[str] = Field(default=None, max_length=240)
    occurred_on: Optional[date] = None


class CostingUpdate(BaseModel):
    title: Optional[str] = Field(default=None, max_length=240)
    notes: Optional[str] = None
    occurred_on: Optional[date] = None
    lines: Optional[list[CostingLineIn]] = None


class CostingJobIn(BaseModel):
    job_id: int


class CostingLineOut(ORMModel):
    id: int
    sort_order: int
    line_type: str
    description: str
    quantity: Decimal
    rate: Decimal
    markup_percent: Decimal
    auto_group: bool = True
    rate_mode: Optional[str] = None
    group_label: Optional[str] = None
    job_id: Optional[int] = None
    job_number: Optional[str] = None
    cost: Decimal
    total: Decimal
    profit: Decimal


class CostingGroupOut(BaseModel):
    label: Optional[str] = None
    cost: Decimal
    total: Decimal
    profit: Decimal


class BudgetLineIn(BaseModel):
    description: str = Field(default="", max_length=240)
    quantity: Decimal = Decimal("1")
    value: Decimal = Decimal("0")
    group_label: Optional[str] = Field(default=None, max_length=80)
    is_heading: bool = False
    # cost or income. Income is the plan on the left of Budget vs Actual.
    section: str = "cost"


class BudgetLineOut(BaseModel):
    id: int
    sort_order: int
    description: str
    quantity: Decimal
    value: Decimal
    line_total: Decimal
    group_label: Optional[str] = None
    is_heading: bool = False
    section: str = "cost"


class BudgetReplace(BaseModel):
    lines: list[BudgetLineIn] = Field(default_factory=list)
    # quotes follows the paper-trail quotes. manual uses quoted_amount. lines uses income lines.
    income_source: str = "quotes"
    quoted_amount: Optional[Decimal] = None


class BudgetOut(BaseModel):
    project_id: int
    lines: list[BudgetLineOut] = Field(default_factory=list)
    projected_cost: Decimal
    projected_income: Decimal = Decimal("0")
    income_source: str = "quotes"
    quoted_amount: Optional[Decimal] = None


class RawCostLineIn(BaseModel):
    description: str = Field(default="", max_length=240)
    supplier_cost: Decimal = Decimal("0")
    quantity: Decimal = Decimal("1")
    markup_percent: Decimal = Decimal("0")
    group_label: Optional[str] = Field(default=None, max_length=80)
    is_heading: bool = False
    # materials: bill of materials. share: a percent of the materials cost.
    section: str = Field(default="materials", max_length=16)


class RawCostLineOut(BaseModel):
    id: int
    sort_order: int
    description: str
    supplier_cost: Decimal
    quantity: Decimal
    markup_percent: Decimal
    total_cost: Decimal
    line_total: Decimal
    profit: Decimal
    group_label: Optional[str] = None
    is_heading: bool = False
    section: str = "materials"


class RawCostHeadingOut(BaseModel):
    name: str
    total_cost: Decimal
    line_total: Decimal
    profit: Decimal


class RawCostReplace(BaseModel):
    lines: list[RawCostLineIn] = Field(default_factory=list)


class RawCostOut(BaseModel):
    project_id: int
    lines: list[RawCostLineOut] = Field(default_factory=list)
    headings: list[RawCostHeadingOut] = Field(default_factory=list)
    # Sum of the bill of materials total cost. Share lines take a percent of this.
    materials_cost: Decimal = Decimal("0")
    total_cost: Decimal
    line_total: Decimal
    profit: Decimal


class CostingSheetOut(ORMModel):
    id: int
    project_id: int
    project_name: Optional[str] = None
    client_id: Optional[int] = None
    client_name: Optional[str] = None
    number: str
    title: str
    notes: Optional[str] = None
    occurred_on: Optional[date] = None
    lines: list[CostingLineOut] = Field(default_factory=list)
    groups: list[CostingGroupOut] = Field(default_factory=list)
    cost: Decimal
    total: Decimal
    profit: Decimal
    created_at: datetime
    updated_at: datetime
    company_name: Optional[str] = None


class AdminFolderCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    parent_id: Optional[int] = None


class AdminFolderUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=80)
    parent_id: Optional[int] = None


class AdminFolderOut(ORMModel):
    id: int
    parent_id: Optional[int] = None
    name: str
    path: str = ""


class AdminCrumb(BaseModel):
    id: int
    name: str


class AdminDocumentUpdate(BaseModel):
    label: Optional[str] = Field(default=None, min_length=1, max_length=160)
    folder_id: Optional[int] = None


class AdminDocumentOut(ORMModel):
    id: int
    folder_id: Optional[int] = None
    label: str
    filename: str
    content_type: str
    size_bytes: int
    path: str = ""
    created_at: datetime


class AdminCabinetOut(BaseModel):
    folder_id: Optional[int] = None
    breadcrumbs: list[AdminCrumb] = Field(default_factory=list)
    folders: list[AdminFolderOut] = Field(default_factory=list)
    documents: list[AdminDocumentOut] = Field(default_factory=list)
    tree: list[AdminFolderOut] = Field(default_factory=list)


class AdminSearchOut(BaseModel):
    folders: list[AdminFolderOut] = Field(default_factory=list)
    documents: list[AdminDocumentOut] = Field(default_factory=list)
