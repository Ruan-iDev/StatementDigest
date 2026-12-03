"""Stone Flow tables. Jobcards on a client, separate from Cabinet Flow jobs."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Optional

from sqlalchemy import JSON, Boolean, DateTime, ForeignKey, Integer, Numeric, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


class StoneJob(Base):
    __tablename__ = "stone_jobs"
    __table_args__ = (UniqueConstraint("user_profile_id", "number", name="uq_stone_job_number"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_profile_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("user_profiles.id"), nullable=False, index=True
    )
    number: Mapped[str] = mapped_column(String(20), nullable=False)
    party_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("practice_parties.id"), nullable=False, index=True
    )
    job_reference: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    # Manual nest: part positions, turns, and edge instructions for the cutting report.
    nest_plan: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow
    )

    lines: Mapped[list["StoneJobLine"]] = relationship(
        back_populates="job",
        cascade="all, delete-orphan",
        order_by="StoneJobLine.sort_order",
    )


class StoneJobLine(Base):
    __tablename__ = "stone_job_lines"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    job_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("stone_jobs.id", ondelete="CASCADE"), nullable=False, index=True
    )
    product_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("practice_stock_items.id"), nullable=True
    )
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    quantity: Mapped[Decimal] = mapped_column(Numeric(18, 3), nullable=False, default=Decimal("1"))
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    family: Mapped[str] = mapped_column(String(32), nullable=False, default="quantitative")
    group_name: Mapped[Optional[str]] = mapped_column(String(80), nullable=True)
    length_mm: Mapped[Optional[Decimal]] = mapped_column(Numeric(18, 2), nullable=True)
    width_mm: Mapped[Optional[Decimal]] = mapped_column(Numeric(18, 2), nullable=True)
    source_product_id: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    detail: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(String(1000), nullable=True)
    bundle_path: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)
    unit_price: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, default=Decimal("0"))
    vat_rate: Mapped[Decimal] = mapped_column(Numeric(6, 3), nullable=False, default=Decimal("0"))
    line_ex_vat: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, default=Decimal("0"))
    vat_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, default=Decimal("0"))
    line_total: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, default=Decimal("0"))

    job: Mapped[StoneJob] = relationship(back_populates="lines")


class StoneOptimizerSettings(Base):
    """Blade, four trim sides, and cut stages for Square Meter products. Timber keeps the Cabinet blade."""

    __tablename__ = "stone_optimizer_settings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_profile_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("user_profiles.id"), nullable=False, unique=True, index=True
    )
    blade_mm: Mapped[Decimal] = mapped_column(Numeric(8, 2), nullable=False, default=Decimal("3.2"))
    # Older single trim. A side that is still empty is read from this value.
    trim_mm: Mapped[Decimal] = mapped_column(Numeric(8, 2), nullable=False, default=Decimal("10"))
    # Unused. Turning is stored on each timber and square meter product.
    allow_rotation: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    trim_length_1_mm: Mapped[Optional[Decimal]] = mapped_column(Numeric(8, 2), nullable=True)
    trim_length_2_mm: Mapped[Optional[Decimal]] = mapped_column(Numeric(8, 2), nullable=True)
    trim_width_1_mm: Mapped[Optional[Decimal]] = mapped_column(Numeric(8, 2), nullable=True)
    trim_width_2_mm: Mapped[Optional[Decimal]] = mapped_column(Numeric(8, 2), nullable=True)
    max_stages: Mapped[int] = mapped_column(Integer, nullable=False, default=3)
