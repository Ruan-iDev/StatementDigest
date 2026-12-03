"""Phone lists stay on the current server rows. Opening one record loads the rest."""

from datetime import date
from decimal import Decimal

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import UserProfile
from app.modules.practice.api import project_summaries
from app.modules.practice.commerce import document_summaries
from app.modules.practice.models import (
    PracticeDocument,
    PracticeDocumentLine,
    PracticeEntry,
    PracticeParty,
    PracticeProject,
)


def _books():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(
        bind=engine,
        tables=[
            UserProfile.__table__,
            PracticeParty.__table__,
            PracticeProject.__table__,
            PracticeDocument.__table__,
            PracticeDocumentLine.__table__,
            PracticeEntry.__table__,
        ],
    )
    db = sessionmaker(bind=engine, autoflush=False)()
    profile = UserProfile(name="Books", fy_start_month=3, currency="ZAR")
    db.add(profile)
    db.flush()
    client = PracticeParty(user_profile_id=profile.id, kind="client", name="North Yard")
    db.add(client)
    db.flush()
    project = PracticeProject(
        user_profile_id=profile.id,
        client_id=client.id,
        name="Gazebo Bar",
        reference="GB-1",
        status="open",
    )
    db.add(project)
    db.flush()
    quote = PracticeDocument(
        user_profile_id=profile.id,
        kind="quote",
        number="QTE-1",
        title="Timber",
        amount=Decimal("80.00"),
        issued_on=date(2026, 9, 1),
        party_id=client.id,
        status="draft",
    )
    db.add(quote)
    db.flush()
    db.add(
        PracticeDocumentLine(
            document_id=quote.id,
            item="Beam",
            description="Oak",
            quantity=Decimal("2"),
            unit_price=Decimal("40.00"),
            amount=Decimal("80.00"),
            sort_order=0,
        )
    )
    db.add(
        PracticeEntry(
            user_profile_id=profile.id,
            project_id=project.id,
            entry_type="note",
            title="Site visit",
            occurred_on=date(2026, 9, 2),
        )
    )
    db.commit()
    return db, profile.id, quote.id, project.id


def test_quote_list_is_the_server_row_without_lines():
    db, profile_id, quote_id, _project_id = _books()
    rows = document_summaries(db, profile_id, "quote")
    assert len(rows) == 1
    row = rows[0]
    assert row.id == quote_id
    assert row.number == "QTE-1"
    assert row.title == "Timber"
    assert row.amount == Decimal("80.00")
    assert row.party_name == "North Yard"
    assert row.balance == Decimal("80.00")
    assert "lines" not in row.model_dump()


def test_project_list_is_the_server_row_without_the_trail():
    db, profile_id, _quote_id, project_id = _books()
    rows = project_summaries(db, profile_id)
    assert len(rows) == 1
    row = rows[0]
    assert row.id == project_id
    assert row.name == "Gazebo Bar"
    assert row.reference == "GB-1"
    assert row.client_name == "North Yard"
    assert "entries" not in row.model_dump()
