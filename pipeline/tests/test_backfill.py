"""backfill and FIRMS catch-up: window arithmetic and the requests they make."""

from __future__ import annotations

from datetime import date
from typing import Any

import pytest

import backfill
import pipeline
from fetchers import firms
from tests.fakes import FakeSupabase
from tests.test_validate import event

TODAY = date(2026, 12, 8)


def test_windows_cover_the_range_newest_first_without_gaps() -> None:
    got = list(backfill.windows(date(2026, 11, 1), TODAY, 10))
    assert got == [
        (date(2026, 11, 29), TODAY),
        (date(2026, 11, 19), date(2026, 11, 28)),
        (date(2026, 11, 9), date(2026, 11, 18)),
        (date(2026, 11, 1), date(2026, 11, 8)),
    ]


def test_backfill_runs_each_window_through_the_pipeline(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[tuple[date, date]] = []

    def fetch_window(start: date, end: date) -> list[Any]:
        calls.append((start, end))
        return [event(id=f"USGS-{start}", external_id=str(start))]

    monkeypatch.setitem(backfill.BACKFILLS, "usgs", backfill.Backfill("usgs", 30, fetch_window))
    identity = pipeline.SourceSpec("USGS", list, "events", ("id",), pipeline.validate_event,
                                   lambda r: r)  # fmt: skip
    monkeypatch.setitem(pipeline.SOURCES, "usgs", identity)
    client = FakeSupabase()
    results = backfill.backfill("usgs", 60, client=client, today=TODAY)
    assert calls == [(date(2026, 11, 9), TODAY), (date(2026, 10, 10), date(2026, 11, 8))]
    assert [r.status for r in results] == ["ok", "ok"] and len(client.rows("events")) == 2


@pytest.fixture
def firms_requests(monkeypatch: pytest.MonkeyPatch) -> list[tuple[int, str | None]]:
    seen: list[tuple[int, str | None]] = []

    def fake_fetch(
        *, days: int = 2, date: str | None = None, product: str | None = None
    ) -> list[Any]:
        seen.append((days, date))
        return []

    monkeypatch.setattr(firms, "fetch", fake_fetch)
    return seen


def test_firms_short_gap_is_one_regular_request(firms_requests: list[Any]) -> None:
    firms.fetch_since(date(2026, 12, 7), today=TODAY)
    assert firms_requests == [(2, None)]


def test_firms_long_gap_is_fetched_in_five_day_chunks(firms_requests: list[Any]) -> None:
    firms.fetch_since(date(2026, 11, 26), today=TODAY)  # 13 days
    assert firms_requests == [(5, "2026-11-26"), (5, "2026-12-01"), (3, "2026-12-06")]


def test_firms_gap_is_capped_at_retention(firms_requests: list[Any]) -> None:
    firms.fetch_since(date(2025, 1, 1), today=TODAY)
    assert firms_requests[0] == (5, "2026-11-09")  # 30 days back, not 2025
    assert sum(days for days, _ in firms_requests) == 30


def test_pipeline_catches_up_from_newest_stored_hotspot(
    monkeypatch: pytest.MonkeyPatch, firms_requests: list[Any]
) -> None:
    monkeypatch.setattr(pipeline, "datetime", type("D", (), {"now": staticmethod(
        lambda tz=None: __import__("datetime").datetime(2026, 12, 8, 6, tzinfo=tz))}))  # fmt: skip
    client = FakeSupabase()
    stored = {"id": "FIRMS-old", "source": "FIRMS", "started_at": "2026-12-01T07:33:00+00:00"}
    client.tables["events"] = {("FIRMS-old",): stored}
    spec = pipeline.with_firms_catch_up(pipeline.SOURCES["firms"], client)
    spec.fetch()
    assert firms_requests == [(5, "2026-12-01"), (3, "2026-12-06")]
