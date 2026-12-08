"""NASA EONET natural events (wildfires, floods, storms, volcanoes...) near India.

API: https://eonet.gsfc.nasa.gov/docs/v3  (no key)
Supports historical queries (start/end), so backfill reuses fetch().
An event carries a list of dated geometries: a storm's is its track.
"""

from __future__ import annotations

import logging
import re
from datetime import UTC, datetime, timedelta
from typing import Any

from config import EONET_LOOKBACK_DAYS, INDIA_BBOX
from fetchers.common import float_or_none, to_utc
from fetchers.http import get_with_retry
from models import Category, EventRow, Severity

logger = logging.getLogger(__name__)

ENDPOINT = "https://eonet.gsfc.nasa.gov/api/v3/events"

# EONET category id -> ours. None: skipped (USGS is the earthquake source).
CATEGORY_MAP: dict[str, Category | None] = {
    "wildfires": "fire",
    "floods": "flood",
    "severeStorms": "storm",  # refined to "cyclone" by title, below
    "volcanoes": "volcano",
    "landslides": "landslide",
    "drought": "drought",
    "earthquakes": None,
}
CYCLONE_TITLE = re.compile(r"cyclone|depression|typhoon|hurricane", re.IGNORECASE)


def build_params(
    start: str | None = None, end: str | None = None, *, now: datetime | None = None
) -> dict[str, Any]:
    now = now or datetime.now(UTC)
    box = INDIA_BBOX
    return {
        "status": "all",  # open and closed: a closed event still needs its final state
        # EONET's bbox order: min lon, max lat, max lon, min lat
        "bbox": f"{box['west']},{box['north']},{box['east']},{box['south']}",
        "start": start or (now - timedelta(days=EONET_LOOKBACK_DAYS)).strftime("%Y-%m-%d"),
        "end": end or now.strftime("%Y-%m-%d"),
    }


def storm_severity(knots: float) -> Severity:
    """IMD cyclone scale on max sustained wind: <34 kt depression, 34-63 cyclonic
    storm, 64-89 very severe, >=90 extremely severe / super cyclonic."""
    if knots >= 90:
        return "extreme"
    if knots >= 64:
        return "high"
    if knots >= 34:
        return "medium"
    return "low"


def fire_severity(acres: float) -> Severity:
    if acres >= 100_000:
        return "extreme"
    if acres >= 10_000:
        return "high"
    if acres >= 1_000:
        return "medium"
    return "low"


def _representative_point(geom: dict[str, Any]) -> tuple[float, float]:
    """(lon, lat) of a Point, or the vertex average of a Polygon's outer ring."""
    coords = geom["coordinates"]
    if geom["type"] == "Point":
        return float(coords[0]), float(coords[1])
    ring = coords[0]
    return (sum(float(p[0]) for p in ring) / len(ring), sum(float(p[1]) for p in ring) / len(ring))


def _in_bbox(lon: float, lat: float) -> bool:
    return (
        INDIA_BBOX["west"] <= lon <= INDIA_BBOX["east"]
        and INDIA_BBOX["south"] <= lat <= INDIA_BBOX["north"]
    )


def transform(event: dict[str, Any]) -> EventRow | None:
    """One EONET event to an `events` row; None for a category we don't keep."""
    cat_id = event["categories"][0]["id"]
    if cat_id in CATEGORY_MAP and CATEGORY_MAP[cat_id] is None:
        return None
    category: Category = CATEGORY_MAP.get(cat_id) or "other"
    if category == "storm" and CYCLONE_TITLE.search(event.get("title") or ""):
        category = "cyclone"

    geoms = sorted(event["geometry"], key=lambda g: g["date"])
    if not geoms:
        raise ValueError("no geometry")
    started = to_utc(geoms[0]["date"])
    last_seen = to_utc(geoms[-1]["date"])
    if started is None or last_seen is None:
        raise ValueError("unparseable geometry date")

    # Position: the latest observation inside the India box (a storm may track out of it).
    points = [_representative_point(g) for g in geoms]
    lon, lat = next((p for p in reversed(points) if _in_bbox(*p)), points[-1])

    magnitudes = [m for g in geoms if (m := float_or_none(g.get("magnitudeValue"))) is not None]
    unit = next((g.get("magnitudeUnit") for g in geoms if g.get("magnitudeUnit")), None)
    peak = max(magnitudes) if magnitudes else None
    severity: Severity = "low"
    if peak is not None and unit == "kts":
        severity = storm_severity(peak)
    elif peak is not None and unit == "acres":
        severity = fire_severity(peak)

    # EONET's `closed` is a date at 00:00, which can precede the last observation on
    # the same day; an event can't close before it was last seen.
    closed = to_utc(event.get("closed"))
    closed_at = max(closed, last_seen) if closed else None

    shapes = [{"type": g["type"], "coordinates": g["coordinates"]} for g in geoms]
    geometry = (
        shapes[0] if len(shapes) == 1 else {"type": "GeometryCollection", "geometries": shapes}
    )
    sources = ", ".join(s["id"] for s in event.get("sources") or [])
    peak_text = f"Peak magnitude: {peak:g} {unit}. " if peak is not None else ""

    return {
        "id": f"EONET-{event['id']}",
        "external_id": event["id"],
        "source": "EONET",
        "category": category,
        "title": event.get("title") or f"{cat_id} event",
        "description": (
            f"{event['categories'][0].get('title', cat_id)}. {peak_text}"
            f"Observations: {len(geoms)}. Reported by: {sources or 'n/a'}."
        ),
        "severity": severity,
        "severity_value": peak,
        "severity_unit": unit if peak is not None else None,
        "status": "closed" if closed_at else "open",
        "started_at": started.isoformat(),
        "closed_at": closed_at.isoformat() if closed_at else None,
        "latitude": lat,
        "longitude": lon,
        "place_name": None,
        "geometry": geometry,
        "source_url": event.get("link") or "https://eonet.gsfc.nasa.gov/",
        "raw": event,
    }


def fetch(
    start: str | None = None, end: str | None = None, *, now: datetime | None = None
) -> list[EventRow]:
    params = build_params(start, end, now=now)
    logger.info("EONET: fetching start=%s end=%s", params["start"], params["end"])
    resp = get_with_retry("EONET", ENDPOINT, params=params, timeout=(15, 60))
    resp.raise_for_status()
    events: list[dict[str, Any]] = resp.json()["events"]
    logger.info("EONET: received %d events", len(events))

    rows: list[EventRow] = []
    for event in events:
        try:
            row = transform(event)
        except (KeyError, IndexError, TypeError, ValueError) as exc:
            logger.warning("EONET: skipping event %s: %s", event.get("id"), exc)
            continue
        if row is not None:
            rows.append(row)
    logger.info("EONET: kept %d of %d events", len(rows), len(events))
    return rows
