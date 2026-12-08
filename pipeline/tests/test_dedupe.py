"""dedupe.find_duplicates: the three cross-source / cross-run rules."""

from __future__ import annotations

from typing import Any

import pytest

from dedupe import find_duplicates, storm_name


def row(
    id_: str, source: str, category: str, title: str, started: str, **kw: Any
) -> dict[str, Any]:
    return {
        "id": id_,
        "source": source,
        "category": category,
        "title": title,
        "started_at": started,
        "updated_at": kw.pop("updated_at", "2026-12-08T10:00:00+00:00"),
        "geometry": kw.pop("geometry", {"type": "Point", "coordinates": [85.0, 17.0]}),
        "raw": kw.pop("raw", {}),
        **kw,
    }


def gdacs_ref(event_type: str, eventid: int) -> dict[str, Any]:
    url = f"https://www.gdacs.org/report.aspx?eventtype={event_type}&eventid={eventid}"
    return {"sources": [{"id": "GDACS", "url": url}]}


GDACS_FLOOD = row(
    "GDACS-FL-1104248", "GDACS", "flood", "Flood in India", "2026-10-20T01:00:00+00:00"
)
GDACS_AKVAN = row(
    "GDACS-TC-1001351", "GDACS", "cyclone", "Tropical Cyclone AKVAN-26", "2026-11-16T18:00:00+00:00"
)
GDACS_ONE = row(
    "GDACS-TC-1001326",
    "GDACS",
    "cyclone",
    "Tropical Cyclone ONE-26",
    "2026-09-22T18:00:00+00:00",
    geometry={"type": "Point", "coordinates": [83.7, 18.1]},
)


def test_eonet_copy_of_a_gdacs_alert_points_to_it() -> None:
    eonet = row(
        "EONET-EONET_1",
        "EONET",
        "flood",
        "Flood in India 1104248",
        "2026-10-19T00:00:00+00:00",
        raw=gdacs_ref("FL", 1104248),
    )
    assert find_duplicates([GDACS_FLOOD, eonet]) == {"EONET-EONET_1": "GDACS-FL-1104248"}


def test_eonet_wildfire_from_gdacs_we_dont_hold_stays_canonical() -> None:
    eonet = row(
        "EONET-EONET_2",
        "EONET",
        "fire",
        "Wildfire in India 1034185",
        "2026-11-15T00:00:00+00:00",
        raw=gdacs_ref("WF", 1034185),
    )
    assert find_duplicates([GDACS_FLOOD, eonet]) == {}


def test_cyclone_matched_by_name() -> None:
    eonet = row(
        "EONET-EONET_26494",
        "EONET",
        "cyclone",
        "Tropical Cyclone Akvan",
        "2026-11-16T18:00:00+00:00",
    )
    assert find_duplicates([GDACS_AKVAN, eonet]) == {"EONET-EONET_26494": "GDACS-TC-1001351"}


def test_cyclone_matched_by_track_when_names_differ() -> None:
    track = {
        "type": "GeometryCollection",
        "geometries": [
            {"type": "Point", "coordinates": [86.0, 16.5]},
            {"type": "Point", "coordinates": [84.0, 18.0]},
        ],
    }
    eonet = row(
        "EONET-EONET_9",
        "EONET",
        "cyclone",
        "Tropical Cyclone 01B",
        "2026-09-22T12:00:00+00:00",
        geometry=track,
    )
    assert find_duplicates([GDACS_ONE, eonet]) == {"EONET-EONET_9": "GDACS-TC-1001326"}


def test_different_storms_at_the_same_time_are_not_merged() -> None:
    arabian_sea = {"type": "Point", "coordinates": [65.0, 15.0]}  # ~2,000 km away
    eonet = row(
        "EONET-EONET_10",
        "EONET",
        "cyclone",
        "Tropical Cyclone 02A",
        "2026-09-22T12:00:00+00:00",
        geometry=arabian_sea,
    )
    assert find_duplicates([GDACS_ONE, eonet]) == {}


def test_same_name_months_apart_is_not_merged() -> None:
    eonet = row(
        "EONET-EONET_11", "EONET", "cyclone", "Tropical Cyclone Akvan", "2026-06-01T00:00:00+00:00"
    )
    assert find_duplicates([GDACS_AKVAN, eonet]) == {}


def test_usgs_old_preferred_id_points_to_the_current_one() -> None:
    old = row(
        "USGS-usauto6000u4ty",
        "USGS",
        "earthquake",
        "M 4.6",
        "2026-11-01T00:00:00+00:00",
        raw={"ids": ",usauto6000u4ty,"},
        updated_at="2026-11-01T06:00:00+00:00",
    )
    new = row(
        "USGS-us6000u4ty",
        "USGS",
        "earthquake",
        "M 4.6",
        "2026-11-01T00:00:00+00:00",
        raw={"ids": ",us6000u4ty,usauto6000u4ty,"},
        updated_at="2026-12-08T06:00:00+00:00",
    )
    assert find_duplicates([old, new]) == {"USGS-usauto6000u4ty": "USGS-us6000u4ty"}


def test_usgs_aliases_without_a_second_row_are_fine() -> None:
    only = row(
        "USGS-us6000u43g",
        "USGS",
        "earthquake",
        "M 4.4",
        "2026-11-01T00:00:00+00:00",
        raw={"ids": ",us6000u43g,usauto6000u43g,attnbcg6,"},
    )
    assert find_duplicates([only]) == {}


@pytest.mark.parametrize(
    ("title", "name"),
    [
        ("Tropical Cyclone AKVAN-26", "akvan"),
        ("Tropical Cyclone Akvan", "akvan"),
        ("Tropical Cyclone 01B", "01b"),
        ("Severe Cyclonic Storm Murasu", "murasu"),
    ],
)
def test_storm_name(title: str, name: str) -> None:
    assert storm_name(title) == name
