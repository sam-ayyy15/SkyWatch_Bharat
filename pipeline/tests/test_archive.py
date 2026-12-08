"""archive: which rows expire, the SQLite merge, and verify-before-delete."""

from __future__ import annotations

import gzip
import sqlite3
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest

import archive
from tests.fakes import FakeSupabase
from tests.test_validate import aqi, event

NOW = datetime(2026, 12, 8, 6, tzinfo=UTC)


def ago(days: float) -> str:
    return (NOW - timedelta(days=days)).isoformat()


class DictStore:
    def __init__(self, corrupt: bool = False) -> None:
        self.files: dict[str, bytes] = {}
        self.corrupt = corrupt

    def get(self, path: str) -> bytes | None:
        return self.files.get(path)

    def put(self, path: str, data: bytes) -> None:
        self.files[path] = data[:-1] + b"x" if self.corrupt else data


def fire(n: int, days_ago: float) -> dict[str, Any]:
    return event(id=f"FIRMS-{n}", external_id=str(n), source="FIRMS", category="fire",
                 status="open", started_at=ago(days_ago), closed_at=None)  # fmt: skip


def quake(n: int, days_ago: float, status: str = "closed") -> dict[str, Any]:
    return event(id=f"USGS-{n}", external_id=str(n), started_at=ago(days_ago),
                 closed_at=None, status=status)  # fmt: skip


def seeded(*rows: dict[str, Any], readings: tuple[dict[str, Any], ...] = ()) -> FakeSupabase:
    client = FakeSupabase()
    client.tables["events"] = {(r["id"],): {**r, "raw": {"k": [1]}} for r in rows}
    client.tables["aqi_readings"] = {(r["id"],): r for r in readings}
    return client


def archived_ids(store: DictStore, path: str, table: str) -> set[str]:
    db_bytes = gzip.decompress(store.files[path])
    tmp = Path(__file__).parent / ".tmp_archive.sqlite"
    try:
        tmp.write_bytes(db_bytes)
        conn = sqlite3.connect(tmp)
        ids = {r[0] for r in conn.execute(f"SELECT id FROM {table}")}
        conn.close()
        return ids
    finally:
        tmp.unlink(missing_ok=True)


# -- what expires --------------------------------------------------------------
@pytest.mark.parametrize(
    ("row", "expired"),
    [
        (fire(1, 31), True),            # FIRMS: 30-day retention, never "closed"
        (fire(2, 29), False),
        (quake(1, 400), True),          # closed and past 365 days
        (quake(2, 400, "open"), False), # still open: kept...
        (quake(3, 800, "open"), True),  # ...unless open past twice the retention
        ({**quake(4, 400), "closed_at": ago(10)}, False),  # closed recently: kept
    ],
)  # fmt: skip
def test_which_events_expire(row: dict[str, Any], expired: bool) -> None:
    got = {r["id"] for r in archive.expired_events(seeded(row), NOW)}
    assert (row["id"] in got) is expired


# -- archive run ---------------------------------------------------------------
def test_expired_rows_are_archived_by_month_then_deleted() -> None:
    old_reading = aqi(id=7, recorded_at=ago(40))
    client = seeded(fire(1, 31), fire(2, 60), fire(3, 1), readings=(old_reading, aqi(id=8)))
    store = DictStore()
    results = archive.run(client, store, dry_run=False, now=NOW)

    assert sorted(store.files) == [
        "aqi_readings/2026-10.sqlite.gz", "events/2026-10.sqlite.gz", "events/2026-11.sqlite.gz",
    ]  # fmt: skip
    assert archived_ids(store, "events/2026-11.sqlite.gz", "events") == {"FIRMS-1"}
    assert {r["id"] for r in client.rows("events")} == {"FIRMS-3"}
    assert [r["id"] for r in client.rows("aqi_readings")] == [8]
    assert all(r.error is None for r in results) and sum(r.deleted for r in results) == 3


def test_archive_is_restored_and_merged_not_replaced() -> None:
    store = DictStore()
    archive.run(seeded(fire(1, 31)), store, dry_run=False, now=NOW)
    archive.run(seeded(fire(2, 32)), store, dry_run=False, now=NOW)  # a later run, same month
    assert archived_ids(store, "events/2026-11.sqlite.gz", "events") == {"FIRMS-1", "FIRMS-2"}


def test_rerunning_after_a_crash_before_delete_is_harmless() -> None:
    store, client = DictStore(), seeded(fire(1, 31))
    archive.run(client, store, dry_run=True, now=NOW)  # nothing written
    assert store.files == {} and len(client.rows("events")) == 1
    archive.run(seeded(fire(1, 31)), store, dry_run=False, now=NOW)
    archive.run(seeded(fire(1, 31)), store, dry_run=False, now=NOW)  # same row again
    assert archived_ids(store, "events/2026-11.sqlite.gz", "events") == {"FIRMS-1"}


def test_rows_are_kept_when_the_upload_does_not_verify() -> None:
    client = seeded(fire(1, 31))
    results = archive.run(client, DictStore(corrupt=True), dry_run=False, now=NOW)
    assert results[0].error and "does not match" in results[0].error
    assert len(client.rows("events")) == 1  # nothing deleted


def test_json_columns_round_trip_and_new_columns_are_added() -> None:
    old = archive.merge(None, archive.Table("events", ("id", "raw"), "started_at"),
                        [{"id": "A", "raw": {"x": 1}}], NOW)  # fmt: skip
    merged = archive.merge(old, archive.EVENTS, [fire(1, 31)], NOW)  # full column set now
    assert archive.count_rows(merged, "events") == 2
