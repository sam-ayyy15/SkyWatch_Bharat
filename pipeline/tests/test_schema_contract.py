"""The SQL schema and the Python data contract must agree.

If a fetcher may emit a value the database CHECK refuses (or the reverse), a whole
upsert batch fails at load time. These tests catch that drift before it ships.
"""

from __future__ import annotations

import re
import typing
from pathlib import Path

import pytest

from models import CATEGORIES, SEVERITIES, SOURCES, STATUSES, EventRow

MIGRATIONS = Path(__file__).resolve().parent.parent / "migrations"
SQL = "\n".join(p.read_text(encoding="utf-8") for p in sorted(MIGRATIONS.glob("*.sql")))


def check_values(column: str) -> set[str]:
    """Values in the `check (<column> in (...))` constraint for a column."""
    match = re.search(rf"check \({column} in \(([^)]*)\)\)", SQL, re.S)
    assert match, f"no IN-list CHECK for {column}"
    return set(re.findall(r"'([^']+)'", match.group(1)))


@pytest.mark.parametrize(
    ("column", "python_values"),
    [("source", SOURCES), ("category", CATEGORIES), ("severity", SEVERITIES),
     ("status", STATUSES)],
)  # fmt: skip
def test_check_constraints_match_python_enums(column: str, python_values: frozenset[str]) -> None:
    assert check_values(column) == set(python_values)


def columns_of(table: str) -> set[str]:
    """Columns from `create table` plus every later `add column if not exists`."""
    body = re.search(rf"create table if not exists public\.{table} \((.*?)\n\);", SQL, re.S)
    assert body, table
    columns = set(re.findall(r"^\s{2}([a-z_]+)\s", body.group(1), re.M)) - {"constraint"}
    for block in re.findall(rf"alter table public\.{table}\n(.*?);", SQL, re.S):
        columns |= set(re.findall(r"add column if not exists\s+([a-z_]+)", block))
    return columns


def test_every_event_field_is_a_column() -> None:
    assert set(typing.get_type_hints(EventRow)) == columns_of("events") - {
        "created_at",
        "updated_at",
    }


def test_pollutant_check_matches_python() -> None:
    from models import POLLUTANTS

    assert check_values("parameter") == set(POLLUTANTS)


def test_every_aqi_field_is_a_column() -> None:
    from models import AqiRow

    assert set(typing.get_type_hints(AqiRow)) == columns_of("aqi_readings") - {"id", "created_at"}


def test_archive_keeps_every_column() -> None:
    import archive

    assert set(archive.EVENT_COLUMNS) == columns_of("events")
    assert set(archive.AQI_COLUMNS) == columns_of("aqi_readings")
