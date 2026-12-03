from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Optional

from pydantic import BaseModel, Field

from app.modules.cabinet.schemas import NestPlan


class JobCreate(BaseModel):
    party_id: int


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


class JobUpdate(BaseModel):
    party_id: Optional[int] = None
    job_reference: Optional[str] = Field(default=None, max_length=120)
    lines: Optional[list[JobLineIn]] = None
    arrange: Optional[bool] = None


class JobOut(BaseModel):
    id: int
    number: str
    party_id: int
    client_name: str
    job_reference: Optional[str] = None
    vat_enabled: bool = False
    vat_rate: Decimal = Decimal("0")
    lines: list[JobLineOut] = Field(default_factory=list)
    nest_plan: NestPlan = Field(default_factory=NestPlan)
    ex_vat: Decimal
    vat: Decimal
    total: Decimal
    created_at: datetime
    updated_at: datetime
