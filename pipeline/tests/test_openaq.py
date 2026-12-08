"""fetchers.openaq: station selection, readings, rate limiting and failure policy."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

import config
from fetchers import openaq
from tests.fakes import FakeResp

NOW = datetime(2026, 12, 8, 14, 0, tzinfo=UTC)


def iso(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def location(loc_id: int = 8039, **overrides: Any) -> dict[str, Any]:
    loc: dict[str, Any] = {
        "id": loc_id, "name": "Bandra, Mumbai - MPCB", "locality": "Mumbai",
        "isMonitor": True, "isMobile": False,
        "coordinates": {"latitude": 19.07, "longitude": 72.88},
        "datetimeLast": {"utc": iso(NOW - timedelta(hours=1))},
        "sensors": [
            {"id": 1, "parameter": {"name": "pm25", "units": "µg/m³"}},
            {"id": 2, "parameter": {"name": "no2", "units": "ppb"}},
            {"id": 3, "parameter": {"name": "temperature", "units": "c"}},
        ],
    }  # fmt: skip
    loc.update(overrides)
    return loc


def latest(sensor: int, value: float, at: datetime) -> dict[str, Any]:
    return {"sensorsId": sensor, "value": value, "datetime": {"utc": iso(at)}}


def test_select_keeps_current_fixed_reference_monitors_freshest_first() -> None:
    stale = location(2, datetimeLast={"utc": iso(NOW - timedelta(hours=200))})
    low_cost = location(3, isMonitor=False)
    mobile = location(4, isMobile=True)
    abroad = location(5, coordinates={"latitude": 39.9, "longitude": 116.4})
    older = location(6, datetimeLast={"utc": iso(NOW - timedelta(hours=5))})
    chosen = openaq.select_locations([older, stale, low_cost, mobile, abroad, location(1)], now=NOW)
    assert [loc["id"] for loc in chosen] == [1, 6]


def test_readings_keep_pollutants_and_drop_faults_and_stale_values() -> None:
    rows = openaq.readings_for(
        location(),
        [
            latest(1, 85.0, NOW - timedelta(hours=1)),
            latest(2, 30.0, NOW - timedelta(hours=1)),
            latest(3, 21.0, NOW - timedelta(hours=1)),  # temperature: not a pollutant
            latest(1, -999.0, NOW - timedelta(hours=1)),  # fault code
            latest(2, 40.0, NOW - timedelta(hours=100)),  # older than 96 h
            latest(99, 1.0, NOW),  # unknown sensor
        ],
        now=NOW,
    )
    assert [(r["parameter"], r["value"], r["unit"]) for r in rows] == [
        ("pm25", 85.0, "µg/m³"),
        ("no2", 30.0, "ppb"),
    ]
    assert rows[0]["location_id"] == "8039" and rows[0]["city"] == "Mumbai"
    assert rows[0]["recorded_at"] == "2026-12-08T13:00:00+00:00"


@pytest.fixture
def fake_api(monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    state: dict[str, Any] = {"locations": [location(1), location(2)], "latest": {}, "sleeps": []}
    monkeypatch.setattr(config, "OPENAQ_API_KEY", "k")
    monkeypatch.setattr(openaq.time, "sleep", state["sleeps"].append)

    def fake_get(source: str, url: str, **kw: Any) -> FakeResp:
        if url.endswith("/locations"):
            return FakeResp({"results": state["locations"]})
        loc_id = int(url.split("/")[-2])
        answer = state["latest"].get(loc_id, [])
        return answer if isinstance(answer, FakeResp) else FakeResp({"results": answer})

    monkeypatch.setattr(openaq, "get_with_retry", fake_get)
    return state


def test_fetch_collects_readings_and_tolerates_one_failed_station(fake_api: dict[str, Any]) -> None:
    fake_api["latest"] = {1: [latest(1, 50.0, NOW)], 2: FakeResp(None, 500, text="x")}
    rows = openaq.fetch(now=NOW)
    assert [(r["location_id"], r["value"]) for r in rows] == [("1", 50.0)]


def test_every_station_failing_fails_the_source(fake_api: dict[str, Any]) -> None:
    fake_api["latest"] = {1: FakeResp(None, 500, text="x"), 2: FakeResp(None, 500, text="x")}
    with pytest.raises(openaq.OpenAQError, match="all 2 location requests failed"):
        openaq.fetch(now=NOW)


def test_spent_rate_limit_waits_for_reset(monkeypatch: pytest.MonkeyPatch) -> None:
    sleeps: list[float] = []
    monkeypatch.setattr(openaq.time, "sleep", sleeps.append)
    spent = FakeResp({}, headers={"X-Ratelimit-Remaining": "0", "X-Ratelimit-Reset": "42"})
    monkeypatch.setattr(openaq, "get_with_retry", lambda *a, **k: spent)
    openaq.get_paced("https://x")
    assert sleeps == [43]


def test_429_waits_and_retries_once(monkeypatch: pytest.MonkeyPatch) -> None:
    sleeps: list[float] = []
    monkeypatch.setattr(openaq.time, "sleep", sleeps.append)
    answers = [FakeResp(None, 429, headers={"X-Ratelimit-Reset": "10"}), FakeResp({"results": []})]
    monkeypatch.setattr(openaq, "get_with_retry", lambda *a, **k: answers.pop(0))
    assert openaq.get_paced("https://x").status_code == 200
    assert sleeps == [11]


def test_missing_key_fails_clearly(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(config, "OPENAQ_API_KEY", None)
    with pytest.raises(openaq.OpenAQError, match="OPENAQ_API_KEY is not set"):
        openaq.fetch()
