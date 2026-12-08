"""Row normalization between validation and load: place, scope, units, city names.

Every function here is a pure function of the row's source fields, so normalizing
an already-normalized row gives the same result (tools/renormalize.py relies on this).
"""

from __future__ import annotations

import logging
import re
from collections.abc import Mapping
from typing import Any

from config import CATEGORY_SCOPE_KM, SCOPE_KM
from geo import IndiaGeo, geojson_points, india

logger = logging.getLogger(__name__)

Row = Mapping[str, Any]

# ---------------------------------------------------------------------------
# Units: CPCB's National AQI takes CO in mg/m³ and every other pollutant in µg/m³.
# Gas mixing ratios are converted at 25 °C and 1 atm (molar volume 24.45 L/mol), the
# reference conditions conventionally used with CPCB/NAAQS data.
# ---------------------------------------------------------------------------
MOLAR_VOLUME_L = 24.45
MOLECULAR_WEIGHT = {"no2": 46.0055, "so2": 64.066, "o3": 47.9982, "co": 28.010, "nh3": 17.031}
UG_M3, MG_M3 = "µg/m³", "mg/m³"
UNIT_ALIASES = {
    "µg/m³": UG_M3, "μg/m³": UG_M3, "ug/m3": UG_M3, "µg/m3": UG_M3, "μg/m3": UG_M3,
    "mg/m³": MG_M3, "mg/m3": MG_M3, "ppb": "ppb", "ppm": "ppm",
}  # fmt: skip


# OpenAQ labels CPCB's CO, which CPCB publishes in mg/m³, as "ppb" (seen Dec 2026:
# median 0.76 "ppb"). Ambient CO never falls below ~50 ppb (the clean-air background
# is ~100 ppb), so a CO value under this floor labelled ppb is read as mg/m³.
CO_PPB_FLOOR = 50.0


def cpcb_unit(parameter: str) -> str:
    return MG_M3 if parameter == "co" else UG_M3


def to_cpcb_units(parameter: str, value: float, unit: str) -> tuple[float, str] | None:
    """(value, unit) in CPCB units, or None if the unit can't be converted."""
    unit = _canonical_unit(unit) or ""
    target = cpcb_unit(parameter)
    if unit in (UG_M3, MG_M3):
        ug = value * 1000 if unit == MG_M3 else value
    elif unit in ("ppb", "ppm") and parameter in MOLECULAR_WEIGHT:
        ppb = value * 1000 if unit == "ppm" else value
        ug = ppb * MOLECULAR_WEIGHT[parameter] / MOLAR_VOLUME_L
    else:
        return None
    converted = ug / 1000 if target == MG_M3 else ug
    return round(converted, 4), target


def _canonical_unit(raw: str) -> str | None:
    return UNIT_ALIASES.get(raw.strip()) or UNIT_ALIASES.get(raw.strip().lower())


# ---------------------------------------------------------------------------
# City names from OpenAQ/CPCB station names, which OpenAQ's `locality` usually lacks:
#   "Bandra, Mumbai - MPCB"                  -> Mumbai
#   "Sector - 125, Noida, UP - UPPCB"        -> Noida   (trailing state code dropped)
#   "IHBAS, Dilshad Garden,New Delhi - CPCB" -> New Delhi
#   "Tata Stadium - Jorapokhar - JSPCB"      -> Jorapokhar
#   "Mumbai"                                 -> Mumbai
# ---------------------------------------------------------------------------
AGENCY_SUFFIX = re.compile(r"\s+-\s+[A-Z][A-Za-z]*$")  # " - MPCB", " - CPCB", " - IMD"
STATE_CODES = {
    "UP", "MP", "AP", "HP", "UK", "WB", "TN", "TS", "KA", "KL", "MH", "GJ", "RJ", "PB",
    "HR", "BR", "JH", "OD", "OR", "CG", "AS", "DL", "JK", "GA",
}  # fmt: skip


def city_from_station(name: str | None) -> str | None:
    if not name or not name.strip():
        return None
    base = AGENCY_SUFFIX.sub("", name.strip())
    parts = [p.strip() for p in base.split(",") if p.strip()]
    while len(parts) > 1 and parts[-1].upper() in STATE_CODES:
        parts.pop()
    if not parts:
        return None
    last = parts[-1]
    if len(parts) == 1 and " - " in last:  # "Tata Stadium - Jorapokhar"
        last = last.rsplit(" - ", 1)[-1].strip()
    return last or None


# ---------------------------------------------------------------------------
# Row normalizers: return the normalized row, or None if it is out of scope.
# ---------------------------------------------------------------------------
def normalize_event(row: Row, geo: IndiaGeo | None = None) -> dict[str, Any] | None:
    """State/district come from the row's position. The distance is the closest the
    event came to India: for a storm track, its nearest point, so a cyclone that
    passed the coast and moved out to sea is still in scope."""
    geo = geo or india()
    place = geo.locate(float(row["latitude"]), float(row["longitude"]))
    distance = place.km_from_india
    if distance > 0:
        for lat, lon in geojson_points(row.get("geometry") or {}):
            distance = min(distance, geo.locate(lat, lon).km_from_india)
            if distance == 0:
                break
    limit = CATEGORY_SCOPE_KM.get(row["category"], SCOPE_KM.get(row["source"], 0.0))
    if row["category"] in CATEGORY_SCOPE_KM and SCOPE_KM.get(row["source"], 0.0) is None:
        limit = None  # a source with no limit (GDACS) keeps it
    if limit is not None and distance > limit:
        return None
    return {
        **row,
        "state": place.state,
        "district": place.district,
        "india_distance_km": distance,
    }


def normalize_aqi(row: Row, geo: IndiaGeo | None = None) -> dict[str, Any] | None:
    # Convert from the source's value/unit; on a row normalized before, those are
    # source_value/source_unit, so converting twice never compounds.
    # (A stored row from before migration 002 has these columns, but NULL.)
    raw_value = row.get("source_value")
    raw_unit = row.get("source_unit")
    if raw_value is None or not raw_unit:
        raw_value, raw_unit = row["value"], row["unit"]
    unit_for_conversion = str(raw_unit)
    if (
        row["parameter"] == "co"
        and _canonical_unit(unit_for_conversion) == "ppb"
        and float(raw_value) < CO_PPB_FLOOR
    ):
        unit_for_conversion = MG_M3  # mislabelled CPCB value; source_unit keeps the label
    converted = to_cpcb_units(row["parameter"], float(raw_value), unit_for_conversion)
    if converted is None:
        logger.warning(
            "OpenAQ: dropping %s %s at %s: can't convert unit %r",
            row["parameter"], raw_value, row["location_id"], raw_unit,
        )  # fmt: skip
        return None
    value, cpcb = converted

    state = district = None
    lat, lon = row.get("latitude"), row.get("longitude")
    if lat is not None and lon is not None:
        place = (geo or india()).locate(float(lat), float(lon))
        limit = SCOPE_KM.get("OpenAQ", 0.0)
        if limit is not None and place.km_from_india > limit:
            return None
        state, district = place.state, place.district

    return {
        **row,
        "value": value,
        "unit": cpcb,
        "source_value": float(raw_value),
        "source_unit": str(raw_unit),
        "city": row.get("city") or city_from_station(row.get("location_name")),
        "state": state,
        "district": district,
    }
