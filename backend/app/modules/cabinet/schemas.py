from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Optional

from pydantic import BaseModel, Field


class JobLineIn(BaseModel):
    product_id: int
    quantity: Decimal = Decimal("1")
    length_mm: Optional[Decimal] = None
    width_mm: Optional[Decimal] = None
    source_product_id: Optional[int] = None
    bundle_path: Optional[list] = None
    notes: Optional[str] = Field(default=None, max_length=1000)


class JobLineOut(BaseModel):
    id: int
    product_id: Optional[int] = None
    sort_order: int
    quantity: Decimal
    name: str
    family: str
    group_name: Optional[str] = None
    length_mm: Optional[Decimal] = None
    width_mm: Optional[Decimal] = None
    source_product_id: Optional[int] = None
    detail: Optional[str] = None
    notes: Optional[str] = None
    bundle_path: Optional[list] = None
    unit_price: Decimal
    vat_rate: Decimal
    line_ex_vat: Decimal
    vat_amount: Decimal
    line_total: Decimal


class LabourPreviewIn(BaseModel):
    lines: list[JobLineIn] = Field(default_factory=list)


class PricingLineIn(BaseModel):
    product_id: int
    quantity: Decimal = Decimal("1")
    length_mm: Optional[Decimal] = None
    width_mm: Optional[Decimal] = None
    source_product_id: Optional[int] = None
    detail: Optional[str] = None
    unit_price: Optional[Decimal] = None
    name: Optional[str] = None
    family: Optional[str] = None


class PricingIn(BaseModel):
    lines: list[PricingLineIn] = Field(default_factory=list)


class PricingPieceOut(BaseModel):
    quantity: Decimal
    length_mm: Decimal
    width_mm: Decimal


class PricingRowOut(BaseModel):
    product_id: Optional[int] = None
    name: str
    family: str
    detail: str = ""
    quantity: Decimal
    unit_label: str
    unit_price: Decimal
    line_ex_vat: Decimal
    vat_amount: Decimal
    line_total: Decimal
    pieces: list[PricingPieceOut] = Field(default_factory=list)


class PricingOut(BaseModel):
    rows: list[PricingRowOut]
    ex_vat: Decimal
    vat: Decimal
    total: Decimal


class JobCreate(BaseModel):
    party_id: int


class JobUpdate(BaseModel):
    party_id: Optional[int] = None
    job_reference: Optional[str] = Field(default=None, max_length=120)
    project_id: Optional[int] = None
    lines: Optional[list[JobLineIn]] = None
    # When set, line order is the user's order, including cutting-labour slots.
    arrange: Optional[bool] = None


class NestEdge(BaseModel):
    symbol: str = ""
    note: str = ""


class NestCutout(BaseModel):
    shape: str = ""
    length: Optional[float] = None
    width: Optional[float] = None
    x: Optional[float] = None
    y: Optional[float] = None
    radius: Optional[float] = None


class NestPanel(BaseModel):
    x: Optional[float] = None
    y: Optional[float] = None
    rotation: Optional[int] = None
    edges: dict[str, NestEdge] = Field(default_factory=dict)
    cutouts: list[NestCutout] = Field(default_factory=list)


class NestPlan(BaseModel):
    panels: dict[str, NestPanel] = Field(default_factory=dict)


class JobAssign(BaseModel):
    project_id: int
    job_ids: list[int] = Field(min_length=1)


class JobOut(BaseModel):
    id: int
    number: str
    party_id: int
    client_name: str
    project_id: Optional[int] = None
    job_reference: Optional[str] = None
    vat_enabled: bool
    vat_rate: Decimal
    lines: list[JobLineOut]
    nest_plan: NestPlan = Field(default_factory=NestPlan)
    ex_vat: Decimal
    vat: Decimal
    total: Decimal
    created_at: datetime
    updated_at: datetime


class OptimizerSettingsIn(BaseModel):
    blade_mm: Decimal = Field(ge=0, le=30)
    trim_length_1_mm: Decimal = Field(ge=0, le=100)
    trim_length_2_mm: Decimal = Field(ge=0, le=100)
    trim_width_1_mm: Decimal = Field(ge=0, le=100)
    trim_width_2_mm: Decimal = Field(ge=0, le=100)
    max_stages: int = Field(default=3, ge=2, le=3)


class OptimizerSettingsOut(BaseModel):
    blade_mm: Decimal
    trim_length_1_mm: Decimal
    trim_length_2_mm: Decimal
    trim_width_1_mm: Decimal
    trim_width_2_mm: Decimal
    max_stages: int


def trim_side_mm(row: object, name: str) -> Decimal:
    """One trim side. An empty side falls back to the older single trim distance."""
    value = getattr(row, name, None)
    if value is None:
        value = getattr(row, "trim_mm", None)
    if value is None:
        return Decimal("10")
    return Decimal(value)
