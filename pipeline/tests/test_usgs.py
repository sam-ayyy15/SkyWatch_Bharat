"""fetchers.usgs: query window, transform and per-record error handling.

get_with_retry is replaced by a fake that filters by time as the FDSN service does
(a time without a zone is UTC, a bare date is 00:00 UTC), so no network calls.
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
import requests

from config import USGS_PAGE_LIMIT
from fetchers import usgs

NOW = datetime(2026, 12, 8, 9, 30, 15, tzinfo=UTC)


def quake(qid: str, at: datetime, mag: float | None = 4.6, **props: Any) -> dict[str, Any]:
    return {
        "id": qid,
        "properties": {
            "mag": mag,
            "magType": "mb",
            "time": int(at.timestamp() * 1000),
            "place": "45 km NNE of Port Blair, India",
            "status": "automatic",
            "url": f"https://earthquake.usgs.gov/earthquakes/eventpage/{qid}",
            **props,
        },
        "geometry": {"type": "Point", "coordinates": [92.9, 12.0, 35.0]},
    }


def _fdsn_time(value: str) -> datetime:
    t = datetime.fromisoformat(value)
    return t if t.tzinfo else t.replace(tzinfo=UTC)


class FakeResp:
    def __init__(self, payload: dict[str, Any], status: int = 200) -> None:
        self.payload, self.status_code = payload, status

    def raise_for_status(self) -> None:
        if self.status_code >= 400:
            raise requests.HTTPError(f"{self.status_code} error")

    def json(self) -> dict[str, Any]:
        return self.payload


@pytest.fixture
def fake_usgs(monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    """Serve state['quakes'] that fall inside the requested window."""
    state: dict[str, Any] = {"quakes": [], "params": None}

    def fake_get(source: str, url: str, *, params: dict[str, Any], **kw: Any) -> FakeResp:
        state["params"] = params
        start, end = _fdsn_time(params["starttime"]), _fdsn_time(params["endtime"])
        hits = [
            q
            for q in state["quakes"]
            if start <= datetime.fromtimestamp(q["properties"]["time"] / 1000, UTC) <= end
        ]
        return FakeResp({"features": hits})

    monkeypatch.setattr(usgs, "get_with_retry", fake_get)
    return state


def test_quake_from_earlier_today_utc_is_included(fake_usgs: dict[str, Any]) -> None:
    fake_usgs["quakes"] = [
        quake("just_now", NOW - timedelta(minutes=5)),
        quake("this_morning", datetime(2026, 12, 8, 0, 10, tzinfo=UTC)),
        quake("too_old", NOW - timedelta(days=95)),
    ]
    ids = {e["external_id"] for e in usgs.fetch(now=NOW)}
    assert ids == {"just_now", "this_morning"}
    assert fake_usgs["params"]["endtime"] == "2026-12-08T09:30:15"
    assert fake_usgs["params"]["starttime"] == "2026-09-09"


def test_explicit_window_passes_through_for_backfill() -> None:
    params = usgs.build_params("2025-01-01", "2025-04-01", now=NOW)
    assert (params["starttime"], params["endtime"]) == ("2025-01-01", "2025-04-01")


def test_query_covers_the_nicobar_islands() -> None:
    params = usgs.build_params(now=NOW)
    assert params["minlatitude"] <= 6.75  # Indira Point, India's southernmost point


def test_transform_builds_a_complete_deterministic_row() -> None:
    row = usgs.transform(quake("us7000abcd", NOW - timedelta(hours=2), mag=5.3), now=NOW)
    assert row["id"] == "USGS-us7000abcd"
    assert row["source"] == "USGS" and row["category"] == "earthquake"
    assert (row["severity"], row["severity_value"], row["severity_unit"]) == ("medium", 5.3, "mb")
    assert (row["latitude"], row["longitude"]) == (12.0, 92.9)
    assert row["geometry"] == {"type": "Point", "coordinates": [92.9, 12.0, 35.0]}
    assert row["started_at"] == "2026-12-08T07:30:15+00:00"
    assert row["status"] == "open"
    assert row["raw"]["mag"] == 5.3


@pytest.mark.parametrize(
    ("mag", "expected"),
    [(4.0, "low"), (4.99, "low"), (5.0, "medium"), (6.0, "high"), (6.9, "high"), (7.0, "extreme")],
)
def test_severity_thresholds(mag: float, expected: str) -> None:
    assert usgs.severity_for(mag) == expected


@pytest.mark.parametrize(
    ("status", "age_days", "expected"),
    [("reviewed", 8, "closed"), ("reviewed", 6, "open"), ("automatic", 30, "open")],
)
def test_closed_only_when_reviewed_and_older_than_a_week(
    status: str, age_days: int, expected: str
) -> None:
    row = usgs.transform(quake("q", NOW - timedelta(days=age_days), status=status), now=NOW)
    assert row["status"] == expected


def test_bad_features_are_skipped_not_fatal(
    fake_usgs: dict[str, Any], caplog: pytest.LogCaptureFixture
) -> None:
    good = quake("good", NOW - timedelta(hours=1))
    no_mag = quake("no_mag", NOW - timedelta(hours=1), mag=None)
    no_coords = quake("no_coords", NOW - timedelta(hours=1))
    no_coords["geometry"] = {"type": "Point", "coordinates": []}
    fake_usgs["quakes"] = [good, no_mag, no_coords]
    with caplog.at_level(logging.WARNING, logger="fetchers.usgs"):
        rows = usgs.fetch(now=NOW)
    assert [r["external_id"] for r in rows] == ["good"]
    assert "no_mag: missing magnitude" in caplog.text
    assert "no_coords: missing coordinates" in caplog.text


def test_empty_result_is_an_empty_list(fake_usgs: dict[str, Any]) -> None:
    assert usgs.fetch(now=NOW) == []


def test_http_error_propagates(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(usgs, "get_with_retry", lambda *a, **k: FakeResp({}, status=503))
    with pytest.raises(requests.HTTPError):
        usgs.fetch(now=NOW)


def test_hitting_the_page_limit_warns(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    many = [quake(f"q{i}", NOW - timedelta(minutes=i)) for i in range(USGS_PAGE_LIMIT)]
    monkeypatch.setattr(usgs, "get_with_retry", lambda *a, **k: FakeResp({"features": many}))
    with caplog.at_level(logging.WARNING, logger="fetchers.usgs"):
        usgs.fetch(now=NOW)
    assert "hit the 500-row limit" in caplog.text
