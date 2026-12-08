"""Row shapes for the Supabase tables: the data contract every fetcher returns.

Keys match the table columns exactly (see migrations/), so the ETL, archive and
dashboard all speak one schema.
"""

from __future__ import annotations

from typing import Any, Literal, NotRequired, TypedDict

Source = Literal["USGS", "EONET", "GDACS", "FIRMS"]
Category = Literal[
    "earthquake", "fire", "flood", "cyclone", "storm", "volcano", "landslide", "drought", "other"
]
Severity = Literal["low", "medium", "high", "extreme"]
Status = Literal["open", "closed"]

SOURCES: frozenset[str] = frozenset(Source.__args__)  # type: ignore[attr-defined]  # Literal introspection
CATEGORIES: frozenset[str] = frozenset(Category.__args__)  # type: ignore[attr-defined]
SEVERITIES: frozenset[str] = frozenset(Severity.__args__)  # type: ignore[attr-defined]
STATUSES: frozenset[str] = frozenset(Status.__args__)  # type: ignore[attr-defined]

# Pollutants kept in aqi_readings: the CPCB National AQI inputs that OpenAQ reports.
Pollutant = Literal["pm25", "pm10", "no2", "so2", "o3", "co", "nh3"]
POLLUTANTS: frozenset[str] = frozenset(Pollutant.__args__)  # type: ignore[attr-defined]


class EventRow(TypedDict):
    """One row of the `events` table. `id` is deterministic: '<SOURCE>-<external_id>'."""

    id: str
    external_id: str
    source: Source
    category: Category
    title: str
    description: str | None
    severity: Severity
    severity_value: float | None
    severity_unit: str | None
    status: Status
    started_at: str  # ISO 8601, UTC
    closed_at: str | None
    latitude: float
    longitude: float
    place_name: str | None
    geometry: dict[str, Any]  # GeoJSON
    source_url: str
    raw: dict[str, Any]  # the source's original record, for audit and reprocessing
    # Added by normalize.py (not by fetchers):
    state: NotRequired[str | None]
    district: NotRequired[str | None]
    india_distance_km: NotRequired[float]  # 0 inside India
    # Set only by dedupe.py, never in an upsert payload: id of the row this duplicates.
    duplicate_of: NotRequired[str | None]


class AqiRow(TypedDict):
    """One row of `aqi_readings`: a pollutant concentration (NOT an AQI value).

    Unique on (location_id, parameter, recorded_at). Fetchers emit the source's unit
    (µg/m³, ppb, ppm); normalize.py converts to CPCB units (mg/m³ for CO, else µg/m³).
    """

    location_id: str
    location_name: str | None
    city: str | None
    latitude: float | None
    longitude: float | None
    parameter: Pollutant
    value: float
    unit: str
    recorded_at: str  # ISO 8601, UTC
    # Added by normalize.py: value/unit become CPCB units; the source's are kept.
    source_value: NotRequired[float]
    source_unit: NotRequired[str]
    state: NotRequired[str | None]
    district: NotRequired[str | None]
