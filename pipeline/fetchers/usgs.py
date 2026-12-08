"""USGS earthquakes for the India region, from the FDSN event web service.

API: https://earthquake.usgs.gov/fdsnws/event/1/  (no key needed)
Supports historical queries (starttime/endtime), so backfill reuses fetch().
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime, timedelta
from typing import Any

from config import INDIA_BBOX, USGS_LOOKBACK_DAYS, USGS_MIN_MAGNITUDE, USGS_PAGE_LIMIT
from fetchers.http import get_with_retry
from models import EventRow, Severity

logger = logging.getLogger(__name__)

ENDPOINT = "https://earthquake.usgs.gov/fdsnws/event/1/query"
CLOSE_AFTER = timedelta(days=7)


def build_params(
    start: str | None = None, end: str | None = None, *, now: datetime | None = None
) -> dict[str, Any]:
    """The query. By default: the USGS_LOOKBACK_DAYS days up to `now`, to the second.

    USGS reads a time without a zone as UTC and a bare date as 00:00 UTC. endtime is
    the run's own time, not today's date: a date would cut off every quake since
    midnight UTC.
    """
    now = now or datetime.now(UTC)
    return {
        "format": "geojson",
        "minlatitude": INDIA_BBOX["south"],
        "maxlatitude": INDIA_BBOX["north"],
        "minlongitude": INDIA_BBOX["west"],
        "maxlongitude": INDIA_BBOX["east"],
        "minmagnitude": USGS_MIN_MAGNITUDE,
        "orderby": "time",
        "limit": USGS_PAGE_LIMIT,
        "starttime": start or (now - timedelta(days=USGS_LOOKBACK_DAYS)).strftime("%Y-%m-%d"),
        "endtime": end or now.strftime("%Y-%m-%dT%H:%M:%S"),
    }


def severity_for(mag: float) -> Severity:
    if mag >= 7.0:
        return "extreme"
    if mag >= 6.0:
        return "high"
    if mag >= 5.0:
        return "medium"
    return "low"


def _ms_to_iso(ms: int | float) -> str:
    return datetime.fromtimestamp(ms / 1000, tz=UTC).isoformat()


def transform(feature: dict[str, Any], *, now: datetime) -> EventRow:
    """One GeoJSON feature to an `events` row. Raises on a record that can't be used."""
    feature_id = feature["id"]
    props = feature.get("properties") or {}
    coords = (feature.get("geometry") or {}).get("coordinates") or []
    if len(coords) < 2:
        raise ValueError("missing coordinates")
    lon, lat = float(coords[0]), float(coords[1])
    depth = float(coords[2]) if len(coords) > 2 and coords[2] is not None else None
    if props.get("mag") is None:
        raise ValueError("missing magnitude")
    if props.get("time") is None:
        raise ValueError("missing origin time")
    mag = float(props["mag"])
    mag_type = props.get("magType") or "unknown"
    origin = datetime.fromtimestamp(props["time"] / 1000, tz=UTC)

    # Closed once USGS has reviewed it and a week has passed: aftershock window over.
    closed = props.get("status") == "reviewed" and now - origin > CLOSE_AFTER
    place = props.get("place") or None
    depth_text = f"{depth:.1f} km" if depth is not None else "unknown"

    return {
        "id": f"USGS-{feature_id}",
        "external_id": feature_id,
        "source": "USGS",
        "category": "earthquake",
        "title": props.get("title") or f"M {mag} - {place or 'India region'}",
        "description": (
            f"Magnitude {mag} ({mag_type}) earthquake. Depth: {depth_text}. "
            f"Significance: {props.get('sig', 'n/a')}. "
            f"Tsunami flag: {props.get('tsunami', 0)}."
        ),
        "severity": severity_for(mag),
        "severity_value": mag,
        "severity_unit": mag_type,
        "status": "closed" if closed else "open",
        "started_at": _ms_to_iso(props["time"]),
        "closed_at": None,
        "latitude": lat,
        "longitude": lon,
        "place_name": place,
        "geometry": {"type": "Point", "coordinates": [lon, lat, depth]},
        "source_url": props.get("url") or "https://earthquake.usgs.gov/",
        "raw": props,
    }


def fetch(
    start: str | None = None, end: str | None = None, *, now: datetime | None = None
) -> list[EventRow]:
    now = now or datetime.now(UTC)
    params = build_params(start, end, now=now)
    logger.info(
        "USGS: fetching starttime=%s endtime=%s minmag=%s",
        params["starttime"],
        params["endtime"],
        params["minmagnitude"],
    )
    # Request and parse failures propagate: a broken endpoint fails the source.
    resp = get_with_retry("USGS", ENDPOINT, params=params)
    resp.raise_for_status()
    features: list[dict[str, Any]] = resp.json().get("features", [])
    logger.info("USGS: received %d features", len(features))
    if len(features) >= USGS_PAGE_LIMIT:
        logger.warning(
            "USGS: result hit the %d-row limit; older quakes in the window were cut off",
            USGS_PAGE_LIMIT,
        )

    rows: list[EventRow] = []
    for feature in features:
        try:
            rows.append(transform(feature, now=now))
        except (KeyError, TypeError, ValueError) as exc:
            logger.warning("USGS: skipping feature %s: %s", feature.get("id"), exc)
    logger.info("USGS: kept %d of %d features", len(rows), len(features))
    return rows


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    events = fetch()
    print(f"\n{len(events)} earthquakes")
    for e in events[:5]:
        mag, sev = e["severity_value"], e["severity"]
        print(f"  {e['started_at']}  M{mag:<4} {sev:<7} {e['place_name']}")
