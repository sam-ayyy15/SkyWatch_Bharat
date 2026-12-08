"""validate.validate_event: the `events` data contract, checked at landing."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

import pytest

from validate import parse_utc, validate_aqi, validate_event

NOW = datetime(2026, 12, 8, 12, 0, tzinfo=UTC)


def event(**overrides: Any) -> dict[str, Any]:
    row: dict[str, Any] = {
        "id": "USGS-us1", "external_id": "us1", "source": "USGS", "category": "earthquake",
        "title": "M 4.5 - Assam", "description": "d", "severity": "low",
        "severity_value": 4.5, "severity_unit": "mb", "status": "open",
        "started_at": "2026-12-08T10:00:00+00:00", "closed_at": None,
        "latitude": 26.1, "longitude": 91.7, "place_name": "Assam",
        "geometry": {"type": "Point", "coordinates": [91.7, 26.1]},
        "source_url": "https://earthquake.usgs.gov/", "raw": {},
    }  # fmt: skip
    row.update(overrides)
    return row


def test_a_good_row_passes() -> None:
    assert validate_event(event(), now=NOW) == []


@pytest.mark.parametrize(
    ("overrides", "problem"),
    [
        ({"title": ""}, "title is missing"),
        ({"started_at": None}, "started_at is missing"),
        ({"source": "NOAA", "id": "NOAA-us1"}, "unknown source 'NOAA'"),
        ({"category": "tornado"}, "unknown category 'tornado'"),
        ({"severity": "severe"}, "unknown severity 'severe'"),
        ({"status": "active"}, "unknown status 'active'"),
        ({"id": "us1"}, "id is not '<source>-<external_id>'"),
        ({"latitude": "26.1"}, "latitude/longitude not numeric"),
        ({"latitude": float("nan")}, "latitude/longitude not numeric"),
        # Swapped lat/lon is the classic GeoJSON mistake: [lon, lat] read as [lat, lon].
        ({"latitude": 91.7, "longitude": 26.1}, "outside the India bounding box"),
        ({"latitude": 51.5, "longitude": -0.1}, "outside the India bounding box"),
        ({"started_at": "2026-12-08T10:00:00"}, "started_at is not an ISO timestamp"),
        ({"started_at": "yesterday"}, "started_at is not an ISO timestamp"),
        ({"started_at": "2026-12-09T10:00:00+00:00"}, "is in the future"),
        ({"closed_at": "2026-12-07T00:00:00+00:00"}, "closed_at is before started_at"),
        ({"severity_value": float("inf")}, "severity_value is not a finite number"),
        ({"geometry": [91.7, 26.1]}, "geometry is not a GeoJSON object"),
    ],
)
def test_contract_violations_are_reported(overrides: dict[str, Any], problem: str) -> None:
    problems = validate_event(event(**overrides), now=NOW)
    assert any(problem in p for p in problems), problems


def test_small_clock_skew_is_tolerated() -> None:
    assert validate_event(event(started_at="2026-12-08T12:30:00+00:00"), now=NOW) == []


def test_parse_utc_normalises_offsets() -> None:
    assert parse_utc("2026-12-08T17:30:00+05:30") == datetime(2026, 12, 8, 12, 0, tzinfo=UTC)
    assert parse_utc("2026-12-08T12:00:00") is None
    assert parse_utc(1733659200) is None


def aqi(**overrides: Any) -> dict[str, Any]:
    row: dict[str, Any] = {
        "location_id": "8039", "location_name": "Bandra", "city": "Mumbai",
        "latitude": 19.07, "longitude": 72.88, "parameter": "pm25", "value": 85.0,
        "unit": "µg/m³", "recorded_at": "2026-12-08T11:00:00+00:00",
    }  # fmt: skip
    row.update(overrides)
    return row


def test_a_good_aqi_row_passes() -> None:
    assert validate_aqi(aqi(), now=NOW) == []
    assert validate_aqi(aqi(latitude=None, longitude=None), now=NOW) == []


@pytest.mark.parametrize(
    ("overrides", "problem"),
    [
        ({"unit": ""}, "unit is missing"),
        ({"parameter": "temperature"}, "unknown parameter"),
        ({"value": -1.0}, "outside 0-5000"),
        ({"value": 99999.0}, "outside 0-5000"),
        ({"value": float("nan")}, "value is not a finite number"),
        ({"recorded_at": "2026-12-08 11:00"}, "recorded_at is not an ISO timestamp"),
        ({"recorded_at": "2026-12-10T00:00:00+00:00"}, "is in the future"),
        ({"latitude": 39.9, "longitude": 116.4}, "outside the India bounding box"),
    ],
)
def test_aqi_contract_violations(overrides: dict[str, Any], problem: str) -> None:
    assert any(problem in p for p in validate_aqi(aqi(**overrides), now=NOW))
