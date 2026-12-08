"""fetchers.eonet: category mapping, tracks, position and closing time."""

from __future__ import annotations

from typing import Any

import pytest

from fetchers import eonet
from tests.fakes import FakeResp


def storm(**overrides: Any) -> dict[str, Any]:
    event: dict[str, Any] = {
        "id": "EONET_26494", "title": "Tropical Cyclone Akvan", "link": "https://eonet/x",
        "closed": "2026-11-24T00:00:00Z",
        "categories": [{"id": "severeStorms", "title": "Severe Storms"}],
        "sources": [{"id": "JTWC", "url": "https://jtwc"}],
        "geometry": [
            {"magnitudeValue": 35.0, "magnitudeUnit": "kts", "date": "2026-11-16T18:00:00Z",
             "type": "Point", "coordinates": [86.8, 11.4]},
            {"magnitudeValue": 70.0, "magnitudeUnit": "kts", "date": "2026-11-17T00:00:00Z",
             "type": "Point", "coordinates": [87.2, 11.7]},
        ],
    }  # fmt: skip
    event.update(overrides)
    return event


def test_cyclone_track_row() -> None:
    row = eonet.transform(storm())
    assert row is not None
    assert (row["id"], row["external_id"]) == ("EONET-EONET_26494", "EONET_26494")
    assert row["category"] == "cyclone"  # severeStorms + "Cyclone" in the title
    assert (row["severity"], row["severity_value"], row["severity_unit"]) == ("high", 70.0, "kts")
    assert row["geometry"]["type"] == "GeometryCollection"
    assert len(row["geometry"]["geometries"]) == 2
    assert (row["longitude"], row["latitude"]) == (87.2, 11.7)  # latest observation
    assert row["started_at"] == "2026-11-16T18:00:00+00:00"
    assert row["status"] == "closed" and row["closed_at"] == "2026-11-24T00:00:00+00:00"


def test_storm_without_cyclone_title_stays_a_storm() -> None:
    row = eonet.transform(storm(title="Severe Storm Over Gujarat"))
    assert row is not None and row["category"] == "storm"


def test_position_is_latest_point_inside_india_box() -> None:
    geoms = storm()["geometry"] + [
        {"date": "2026-11-18T00:00:00Z", "type": "Point", "coordinates": [99.5, 16.0]}  # Myanmar
    ]
    row = eonet.transform(storm(geometry=geoms))
    assert row is not None and (row["longitude"], row["latitude"]) == (87.2, 11.7)


def test_closed_date_never_precedes_last_observation() -> None:
    one_point = [{"date": "2026-11-20T12:00:00Z", "type": "Point", "coordinates": [80.0, 15.0]}]
    row = eonet.transform(storm(geometry=one_point, closed="2026-11-20T00:00:00Z"))
    assert row is not None and row["closed_at"] == "2026-11-20T12:00:00+00:00"


def test_open_event() -> None:
    row = eonet.transform(storm(closed=None))
    assert row is not None and (row["status"], row["closed_at"]) == ("open", None)


def test_polygon_position_is_ring_average_and_unknown_category_is_other() -> None:
    poly = {"date": "2026-10-01T00:00:00Z", "type": "Polygon",
            "coordinates": [[[80.0, 20.0], [82.0, 20.0], [82.0, 22.0], [80.0, 22.0]]]}  # fmt: skip
    row = eonet.transform(
        storm(categories=[{"id": "dustHaze", "title": "Dust and Haze"}], geometry=[poly])
    )
    assert row is not None
    assert (row["category"], row["longitude"], row["latitude"]) == ("other", 81.0, 21.0)
    assert row["geometry"] == {"type": "Polygon", "coordinates": poly["coordinates"]}
    assert (row["severity"], row["severity_value"]) == ("low", None)


def test_earthquakes_are_left_to_usgs() -> None:
    assert eonet.transform(storm(categories=[{"id": "earthquakes"}])) is None


@pytest.mark.parametrize(
    ("knots", "expected"), [(33, "low"), (34, "medium"), (64, "high"), (90, "extreme")]
)
def test_imd_storm_scale(knots: float, expected: str) -> None:
    assert eonet.storm_severity(knots) == expected


def test_fetch_skips_bad_events(monkeypatch: pytest.MonkeyPatch) -> None:
    payload = {"events": [storm(), storm(id="EONET_bad", geometry=[])]}
    monkeypatch.setattr(eonet, "get_with_retry", lambda *a, **k: FakeResp(payload))
    assert [r["external_id"] for r in eonet.fetch()] == ["EONET_26494"]


def test_bbox_param_uses_eonet_order() -> None:
    assert eonet.build_params()["bbox"] == "68.1,37.1,97.5,6.5"  # W, N, E, S
