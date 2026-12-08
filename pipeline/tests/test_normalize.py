"""normalize: geographic scope, CPCB unit conversion, city names, idempotency."""

from __future__ import annotations

from typing import Any

import pytest

from geo import IndiaGeo, india
from normalize import city_from_station, normalize_aqi, normalize_event, to_cpcb_units
from tests.test_validate import aqi, event


@pytest.fixture(scope="module")
def geo() -> IndiaGeo:
    return india()  # the real boundary files, loaded once


@pytest.mark.parametrize(
    ("name", "lat", "lon", "state", "district"),
    [
        ("Delhi", 28.6315, 77.2167, "Delhi", "New Delhi"),
        ("Port Blair", 11.62, 92.73, "Andaman and Nicobar Islands", "South Andaman"),
        ("Indira Point", 6.77, 93.83, "Andaman and Nicobar Islands", "Nicobars"),
        ("Gilgit (official boundary)", 35.92, 74.31, "Ladakh", "Gilgit-Baltistan / PoK"),
        ("just off Chennai", 13.05, 80.30, "Tamil Nadu", "Chennai"),
    ],
)
def test_places_in_india(
    geo: IndiaGeo, name: str, lat: float, lon: float, state: str, district: str
) -> None:
    place = geo.locate(lat, lon)
    assert (place.state, place.district, place.km_from_india) == (state, district, 0.0), name


@pytest.mark.parametrize(
    ("lat", "lon", "low", "high"), [(31.55, 74.34, 10, 40), (27.70, 85.32, 60, 100)]
)  # Lahore, Kathmandu
def test_places_outside_india_get_a_distance(
    geo: IndiaGeo, lat: float, lon: float, low: float, high: float
) -> None:
    place = geo.locate(lat, lon)
    assert place.state is None and low < place.km_from_india < high


# -- events: scope per source ------------------------------------------------
def at(lat: float, lon: float, **overrides: Any) -> dict[str, Any]:
    """An event whose geometry matches its position, as fetchers produce them."""
    point = {"type": "Point", "coordinates": [lon, lat]}
    return event(latitude=lat, longitude=lon, geometry=point, **overrides)


def firms_row(lat: float, lon: float) -> dict[str, Any]:
    return at(lat, lon, id="FIRMS-x", external_id="x", source="FIRMS", category="fire")


def test_event_in_india_gets_state_and_district(geo: IndiaGeo) -> None:
    out = normalize_event(at(26.14, 91.74), geo)  # Guwahati
    assert out is not None and (out["state"], out["india_distance_km"]) == ("Assam", 0.0)


def test_firms_fire_in_pakistan_is_out_of_scope(geo: IndiaGeo) -> None:
    assert normalize_event(firms_row(31.55, 74.34), geo) is None  # Lahore, ~20 km out


def test_quake_in_nepal_near_border_is_kept_with_distance(geo: IndiaGeo) -> None:
    out = normalize_event(at(27.70, 85.32), geo)  # Kathmandu
    assert out is not None and out["state"] is None and 60 < out["india_distance_km"] < 100


def test_quake_in_tibet_is_out_of_scope(geo: IndiaGeo) -> None:
    assert normalize_event(at(31.48, 92.05), geo) is None


def test_gdacs_alert_is_kept_at_any_distance(geo: IndiaGeo) -> None:
    bay = at(15.0, 88.0, id="GDACS-TC-1", external_id="TC-1", source="GDACS", category="cyclone")
    out = normalize_event(bay, geo)
    assert out is not None and out["india_distance_km"] > 300


def test_storm_whose_track_passed_india_is_in_scope(geo: IndiaGeo) -> None:
    track = {"type": "GeometryCollection", "geometries": [
        {"type": "Point", "coordinates": [82.3, 16.6]},  # Andhra coast
        {"type": "Point", "coordinates": [88.0, 12.0]},  # then far out in the Bay
    ]}  # fmt: skip
    storm = event(id="EONET-E1", external_id="E1", source="EONET", category="cyclone",
                  latitude=12.0, longitude=88.0, geometry=track)  # fmt: skip
    out = normalize_event(storm, geo)
    assert out is not None and out["india_distance_km"] == 0.0
    assert out["state"] is None  # its position (latest point) is at sea


def test_cyclone_track_ending_offshore_is_in_scope_within_300_km(geo: IndiaGeo) -> None:
    akvan = at(17.2, 84.7, id="EONET-A", external_id="A", source="EONET", category="cyclone")
    out = normalize_event(akvan, geo)  # ~138 km off Andhra Pradesh: beyond 100, within 300
    assert out is not None and 100 < out["india_distance_km"] < 300
    quake_there = at(17.2, 84.7)
    assert normalize_event(quake_there, geo) is None  # quakes keep the 100 km scope


def test_normalizing_twice_changes_nothing(geo: IndiaGeo) -> None:
    once = normalize_event(event(), geo)
    assert once is not None and normalize_event(once, geo) == once


# -- units ---------------------------------------------------------------------
@pytest.mark.parametrize(
    ("parameter", "value", "unit", "expected"),
    [
        ("pm25", 85.0, "µg/m³", (85.0, "µg/m³")),
        ("pm25", 85.0, "μg/m³", (85.0, "µg/m³")),  # Greek mu, not micro sign
        ("no2", 10.0, "ppb", (18.8162, "µg/m³")),  # 10 * 46.0055 / 24.45
        ("so2", 1.0, "ppm", (2620.2863, "µg/m³")),
        ("co", 1000.0, "ppb", (1.1456, "mg/m³")),  # CPCB takes CO in mg/m³
        ("co", 1500.0, "µg/m³", (1.5, "mg/m³")),
        ("o3", 40.0, "µg/m³", (40.0, "µg/m³")),
    ],
)
def test_cpcb_unit_conversion(
    parameter: str, value: float, unit: str, expected: tuple[float, str]
) -> None:
    assert to_cpcb_units(parameter, value, unit) == expected


@pytest.mark.parametrize(("parameter", "unit"), [("pm25", "ppb"), ("no2", "furlongs")])
def test_unconvertible_units(parameter: str, unit: str) -> None:
    assert to_cpcb_units(parameter, 1.0, unit) is None  # particles have no molar mass


def test_aqi_row_is_converted_and_keeps_its_source_values(geo: IndiaGeo) -> None:
    out = normalize_aqi(aqi(parameter="no2", value=10.0, unit="ppb", city=None,
                            location_name="Bandra, Mumbai - MPCB"), geo)  # fmt: skip
    assert out is not None
    assert (out["value"], out["unit"]) == (18.8162, "µg/m³")
    assert (out["source_value"], out["source_unit"]) == (10.0, "ppb")
    assert (out["city"], out["state"]) == ("Mumbai", "Maharashtra")
    assert normalize_aqi(out, geo) == out  # converting again never compounds


def test_stored_row_from_before_migration_002(geo: IndiaGeo) -> None:
    stored = aqi(parameter="co", value=500.0, unit="ppb", source_value=None, source_unit=None)
    out = normalize_aqi(stored, geo)
    assert out is not None and (out["value"], out["source_unit"]) == (0.5728, "ppb")


@pytest.mark.parametrize(
    ("value", "expected_mg"),
    [(0.76, 0.76), (6.05, 6.05), (900.0, 1.031)],  # CPCB mg/m³ mislabelled; real ppb
)
def test_co_labelled_ppb_below_physical_floor_is_read_as_mg(
    geo: IndiaGeo, value: float, expected_mg: float
) -> None:
    out = normalize_aqi(aqi(parameter="co", value=value, unit="ppb"), geo)
    assert out is not None
    assert (out["value"], out["unit"]) == (expected_mg, "mg/m³")
    assert (out["source_value"], out["source_unit"]) == (value, "ppb")  # label kept for audit


def test_aqi_station_outside_india_is_out_of_scope(geo: IndiaGeo) -> None:
    assert normalize_aqi(aqi(latitude=31.55, longitude=74.34), geo) is None  # Lahore


# -- city names ----------------------------------------------------------------
@pytest.mark.parametrize(
    ("name", "city"),
    [
        ("Bandra, Mumbai - MPCB", "Mumbai"),
        ("Sector - 125, Noida, UP - UPPCB", "Noida"),
        ("IHBAS, Dilshad Garden,New Delhi - CPCB", "New Delhi"),
        ("Tata Stadium - Jorapokhar - JSPCB", "Jorapokhar"),
        ("Town Hall - Lal Bagh, Darbhanga - BSPCB", "Darbhanga"),
        ("Mumbai", "Mumbai"),
        ("", None),
        (None, None),
    ],
)
def test_city_from_station_name(name: str | None, city: str | None) -> None:
    assert city_from_station(name) == city
