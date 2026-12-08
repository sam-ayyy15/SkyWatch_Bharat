"""Landing-time validation: rows that break the data contract never reach the database.

Each validator returns a list of problems (empty means valid), so the pipeline can
log exactly why a row was dropped instead of failing the whole batch.
"""

from __future__ import annotations

import math
from collections.abc import Mapping
from datetime import UTC, datetime, timedelta

from config import INDIA_BBOX
from models import CATEGORIES, POLLUTANTS, SEVERITIES, SOURCES, STATUSES

EVENT_REQUIRED = (
    "id", "external_id", "source", "category", "title", "severity", "status",
    "started_at", "latitude", "longitude", "geometry", "source_url",
)  # fmt: skip

# A source clock can run slightly ahead of ours; anything further is a bad timestamp.
MAX_CLOCK_SKEW = timedelta(hours=1)
# The bbox check catches swapped or mangled coordinates; it allows a small margin
# for geometries (tracks, polygons) whose representative point sits on the edge.
BBOX_MARGIN_DEG = 0.5


def parse_utc(value: object) -> datetime | None:
    """An ISO 8601 timestamp with a zone, as UTC; None if missing, naive or unparseable."""
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError:
        return None
    return parsed.astimezone(UTC) if parsed.tzinfo else None


def _finite_number(value: object) -> bool:
    return isinstance(value, int | float) and not isinstance(value, bool) and math.isfinite(value)


def in_india_bbox(lat: float, lon: float, margin: float = BBOX_MARGIN_DEG) -> bool:
    return (
        INDIA_BBOX["south"] - margin <= lat <= INDIA_BBOX["north"] + margin
        and INDIA_BBOX["west"] - margin <= lon <= INDIA_BBOX["east"] + margin
    )


def validate_event(row: Mapping[str, object], *, now: datetime | None = None) -> list[str]:
    now = now or datetime.now(UTC)
    problems = [f"{key} is missing" for key in EVENT_REQUIRED if row.get(key) in (None, "")]
    if problems:
        return problems

    if row["source"] not in SOURCES:
        problems.append(f"unknown source {row['source']!r}")
    if row["category"] not in CATEGORIES:
        problems.append(f"unknown category {row['category']!r}")
    if row["severity"] not in SEVERITIES:
        problems.append(f"unknown severity {row['severity']!r}")
    if row["status"] not in STATUSES:
        problems.append(f"unknown status {row['status']!r}")
    if row["id"] != f"{row['source']}-{row['external_id']}":
        problems.append("id is not '<source>-<external_id>'")

    lat, lon = row["latitude"], row["longitude"]
    if not (_finite_number(lat) and _finite_number(lon)):
        problems.append("latitude/longitude not numeric")
    elif not in_india_bbox(float(lat), float(lon)):  # type: ignore[arg-type]  # checked above
        problems.append(f"({lat}, {lon}) outside the India bounding box")

    started = parse_utc(row["started_at"])
    if started is None:
        problems.append("started_at is not an ISO timestamp with a time zone")
    elif started > now + MAX_CLOCK_SKEW:
        problems.append(f"started_at {row['started_at']} is in the future")

    if row.get("closed_at") is not None:
        closed = parse_utc(row["closed_at"])
        if closed is None:
            problems.append("closed_at is not an ISO timestamp with a time zone")
        elif started is not None and closed < started:
            problems.append("closed_at is before started_at")

    value = row.get("severity_value")
    if value is not None and not _finite_number(value):
        problems.append("severity_value is not a finite number")

    geometry = row["geometry"]
    if not isinstance(geometry, Mapping) or "type" not in geometry:
        problems.append("geometry is not a GeoJSON object")

    return problems


AQI_REQUIRED = ("location_id", "parameter", "value", "unit", "recorded_at")
# Far above any real ambient reading in any unit OpenAQ uses (Delhi PM2.5 peaks near
# 1,000 µg/m³); larger values are instrument faults.
AQI_MAX_VALUE = 5000.0


def validate_aqi(row: Mapping[str, object], *, now: datetime | None = None) -> list[str]:
    now = now or datetime.now(UTC)
    problems = [f"{key} is missing" for key in AQI_REQUIRED if row.get(key) in (None, "")]
    if problems:
        return problems

    if row["parameter"] not in POLLUTANTS:
        problems.append(f"unknown parameter {row['parameter']!r}")
    value = row["value"]
    if not _finite_number(value):
        problems.append("value is not a finite number")
    elif not 0 <= float(value) <= AQI_MAX_VALUE:  # type: ignore[arg-type]  # checked above
        problems.append(f"value {value} outside 0-{AQI_MAX_VALUE:g}")

    recorded = parse_utc(row["recorded_at"])
    if recorded is None:
        problems.append("recorded_at is not an ISO timestamp with a time zone")
    elif recorded > now + MAX_CLOCK_SKEW:
        problems.append(f"recorded_at {row['recorded_at']} is in the future")

    lat, lon = row.get("latitude"), row.get("longitude")
    if lat is not None or lon is not None:
        if not (_finite_number(lat) and _finite_number(lon)):
            problems.append("latitude/longitude not numeric")
        elif not in_india_bbox(float(lat), float(lon)):  # type: ignore[arg-type]
            problems.append(f"({lat}, {lon}) outside the India bounding box")
    return problems
