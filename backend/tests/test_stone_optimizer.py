"""Square Meter cuts keep their own blade, separate from the Cabinet Flow saw."""

from decimal import Decimal

import pytest
from pydantic import ValidationError
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import UserProfile
from app.modules.cabinet.migrate import migrate as migrate_cabinet
from app.modules.cabinet.models import CabinetOptimizerSettings
from app.modules.cabinet.schemas import OptimizerSettingsIn
from app.modules.stone.api import read_optimizer_settings, save_optimizer_settings
from app.modules.stone.migrate import migrate as migrate_stone
from app.modules.stone.models import StoneOptimizerSettings


def _db():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(
        bind=engine,
        tables=[
            UserProfile.__table__,
            CabinetOptimizerSettings.__table__,
            StoneOptimizerSettings.__table__,
        ],
    )
    db = sessionmaker(bind=engine, autoflush=False)()
    profile = UserProfile(name="Workshop")
    db.add(profile)
    db.commit()
    return db, profile.id


def _sides(**overrides: Decimal) -> dict[str, Decimal]:
    sides = {
        "trim_length_1_mm": Decimal("10"),
        "trim_length_2_mm": Decimal("10"),
        "trim_width_1_mm": Decimal("10"),
        "trim_width_2_mm": Decimal("10"),
    }
    sides.update(overrides)
    return sides


def test_square_meter_blade_starts_from_the_cabinet_saw_then_stays_separate():
    db, profile_id = _db()
    db.add(
        CabinetOptimizerSettings(
            user_profile_id=profile_id,
            blade_mm=Decimal("4.5"),
            trim_mm=Decimal("12"),
            allow_rotation=False,
            max_stages=2,
        )
    )
    db.commit()
    first = read_optimizer_settings(db, profile_id)
    assert first.blade_mm == Decimal("4.5")
    assert first.trim_length_1_mm == Decimal("12")
    assert first.trim_length_2_mm == Decimal("12")
    assert first.trim_width_1_mm == Decimal("12")
    assert first.trim_width_2_mm == Decimal("12")
    assert first.max_stages == 2
    saved = save_optimizer_settings(
        OptimizerSettingsIn(
            blade_mm=Decimal("2.8"),
            trim_length_1_mm=Decimal("8"),
            trim_length_2_mm=Decimal("0"),
            trim_width_1_mm=Decimal("8"),
            trim_width_2_mm=Decimal("3"),
            max_stages=3,
        ),
        db,
        profile_id,
    )
    assert saved.blade_mm == Decimal("2.8")
    assert saved.trim_length_2_mm == Decimal("0")
    assert saved.trim_width_2_mm == Decimal("3")
    again = read_optimizer_settings(db, profile_id)
    assert again.blade_mm == Decimal("2.8")
    assert again.trim_length_1_mm == Decimal("8")
    cabinet = db.query(CabinetOptimizerSettings).filter_by(user_profile_id=profile_id).one()
    assert cabinet.blade_mm == Decimal("4.5")
    assert cabinet.trim_mm == Decimal("12")


def test_square_meter_trim_copies_each_saved_side():
    db, profile_id = _db()
    db.add(
        CabinetOptimizerSettings(
            user_profile_id=profile_id,
            blade_mm=Decimal("3.2"),
            trim_mm=Decimal("12"),
            trim_length_1_mm=Decimal("1"),
            trim_length_2_mm=Decimal("2"),
            trim_width_1_mm=Decimal("3"),
            trim_width_2_mm=Decimal("4"),
            max_stages=3,
        )
    )
    db.commit()
    first = read_optimizer_settings(db, profile_id)
    assert first.trim_length_1_mm == Decimal("1")
    assert first.trim_length_2_mm == Decimal("2")
    assert first.trim_width_1_mm == Decimal("3")
    assert first.trim_width_2_mm == Decimal("4")


def test_a_stone_blade_outside_the_range_is_refused():
    with pytest.raises(ValidationError):
        OptimizerSettingsIn(blade_mm=Decimal("40"), max_stages=3, **_sides())
    with pytest.raises(ValidationError):
        OptimizerSettingsIn(blade_mm=Decimal("3.2"), max_stages=3, **_sides(trim_length_2_mm=Decimal("101")))


def test_a_saved_trim_distance_is_copied_onto_each_side():
    engine = create_engine("sqlite:///:memory:")
    with engine.begin() as conn:
        conn.execute(
            text(
                """
                CREATE TABLE cabinet_optimizer_settings (
                    id INTEGER PRIMARY KEY,
                    user_profile_id INTEGER NOT NULL,
                    blade_mm NUMERIC NOT NULL,
                    trim_mm NUMERIC NOT NULL,
                    allow_rotation BOOLEAN NOT NULL,
                    max_stages INTEGER NOT NULL
                )
                """
            )
        )
        conn.execute(
            text(
                """
                INSERT INTO cabinet_optimizer_settings
                (user_profile_id, blade_mm, trim_mm, allow_rotation, max_stages)
                VALUES (1, 3.2, 12, 0, 3)
                """
            )
        )
        conn.execute(
            text(
                """
                CREATE TABLE stone_optimizer_settings (
                    id INTEGER PRIMARY KEY,
                    user_profile_id INTEGER NOT NULL,
                    blade_mm NUMERIC NOT NULL,
                    trim_mm NUMERIC NOT NULL,
                    allow_rotation BOOLEAN NOT NULL,
                    max_stages INTEGER NOT NULL
                )
                """
            )
        )
        conn.execute(
            text(
                """
                INSERT INTO stone_optimizer_settings
                (user_profile_id, blade_mm, trim_mm, allow_rotation, max_stages)
                VALUES (1, 2.8, 6, 1, 2)
                """
            )
        )
    migrate_cabinet(engine)
    migrate_stone(engine)
    with engine.connect() as conn:
        cabinet = conn.execute(
            text(
                """
                SELECT trim_length_1_mm, trim_length_2_mm, trim_width_1_mm, trim_width_2_mm
                FROM cabinet_optimizer_settings
                """
            )
        ).one()
        stone = conn.execute(
            text(
                """
                SELECT trim_length_1_mm, trim_length_2_mm, trim_width_1_mm, trim_width_2_mm
                FROM stone_optimizer_settings
                """
            )
        ).one()
    assert [float(value) for value in cabinet] == [12, 12, 12, 12]
    assert [float(value) for value in stone] == [6, 6, 6, 6]
