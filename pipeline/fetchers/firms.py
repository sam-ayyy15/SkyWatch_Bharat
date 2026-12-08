"""NASA FIRMS satellite fire hotspots over India (VIIRS NOAA-20, near real time).

API: https://firms.modaps.eosdis.nasa.gov/api/area/  (free MAP_KEY, sent in the URL)
Each CSV row is one 375 m pixel flagged as burning at one satellite overpass. History:
the NRT product keeps ~2 months; older dates need the SP (standard) product.

The MAP_KEY is part of the URL path, so it would appear in exception messages and
logs. Everything this module raises or logs is redacted first.
"""

from __future__ import annotations

import csv
import io
import logging
from datetime import UTC, date, datetime, timedelta
from typing import Any

import requests

import config
from fetchers.http import get_with_retry, redact
from models import EventRow, Severity

logger = logging.getLogger(__name__)

URL = "https://firms.modaps.eosdis.nasa.gov/api/area/csv/{key}/{product}/{bbox}/{days}"
EXPECTED_HEADER = "latitude,longitude"


class FirmsError(RuntimeError):
    """A FIRMS failure, with the MAP_KEY already removed from the message."""


def build_url(*, product: str, days: int, date: str | None = None) -> str:
    bbox = config.INDIA_BBOX
    area = f"{bbox['west']},{bbox['south']},{bbox['east']},{bbox['north']}"
    url = URL.format(key=config.FIRMS_MAP_KEY, product=product, bbox=area, days=days)
    return f"{url}/{date}" if date else url


def severity_for(frp_mw: float) -> Severity:
    """Fire radiative power (MW) bands."""
    if frp_mw > 100:
        return "extreme"
    if frp_mw > 50:
        return "high"
    if frp_mw > 10:
        return "medium"
    return "low"


def transform(row: dict[str, str]) -> EventRow:
    """One CSV row to an `events` row. Raises on a row that can't be used.

    The id is built from the CSV's own strings (not re-formatted floats), so the same
    detection always gets the same id.
    """
    lat_s, lon_s = row["latitude"].strip(), row["longitude"].strip()
    lat, lon = float(lat_s), float(lon_s)
    acq_date, acq_time = row["acq_date"].strip(), row["acq_time"].strip().zfill(4)
    observed = datetime.strptime(f"{acq_date} {acq_time}", "%Y-%m-%d %H%M").replace(tzinfo=UTC)
    frp = float(row.get("frp") or 0)
    satellite = (row.get("satellite") or "N20").strip()
    external_id = f"{satellite}-{lat_s}-{lon_s}-{acq_date}-{acq_time}"
    conf = {"l": "low", "n": "nominal", "h": "high"}.get(row.get("confidence", ""), "unknown")
    when = "daytime" if row.get("daynight") == "D" else "night-time"

    return {
        "id": f"FIRMS-{external_id}",
        "external_id": external_id,
        "source": "FIRMS",
        "category": "fire",
        "title": f"Fire hotspot at {lat:.3f}, {lon:.3f}",
        "description": (
            f"VIIRS {satellite} {when} detection, {conf} confidence. "
            f"FRP {frp:g} MW, brightness {row.get('bright_ti4', 'n/a')} K."
        ),
        "severity": severity_for(frp),
        "severity_value": frp,
        "severity_unit": "MW",
        "status": "open",
        "started_at": observed.isoformat(),
        "closed_at": None,
        "latitude": lat,
        "longitude": lon,
        "place_name": None,
        "geometry": {"type": "Point", "coordinates": [lon, lat]},
        "source_url": "https://firms.modaps.eosdis.nasa.gov/map/",
        "raw": dict(row),
    }


def _download(url: str) -> list[dict[str, str]]:
    key = config.FIRMS_MAP_KEY
    try:
        resp = get_with_retry("FIRMS", url, secret=key, timeout=(15, 90))
        resp.raise_for_status()
    except requests.RequestException as exc:
        raise FirmsError(redact(f"{type(exc).__name__}: {exc}", key)) from None
    text = resp.text.lstrip("﻿")
    # FIRMS answers some errors (bad key, bad range) with HTTP 200 and a text message.
    if not text.startswith(EXPECTED_HEADER):
        raise FirmsError(f"not a FIRMS CSV: {redact(text[:120], key)!r}")
    return list(csv.DictReader(io.StringIO(text)))


def fetch(
    *, days: int = config.FIRMS_DAY_RANGE, date: str | None = None, product: str | None = None
) -> list[EventRow]:
    """Hotspots for `days` days ending today, or starting at `date` (YYYY-MM-DD)."""
    if not config.FIRMS_MAP_KEY:
        raise FirmsError("FIRMS_MAP_KEY is not set")
    product = product or config.FIRMS_PRODUCT
    logger.info("FIRMS: fetching %s days=%d date=%s", product, days, date or "latest")
    records = _download(build_url(product=product, days=days, date=date))
    logger.info("FIRMS: received %d detections", len(records))

    rows: list[EventRow] = []
    low_confidence = 0
    for record in records:
        if record.get("confidence") not in config.FIRMS_MIN_CONFIDENCE:
            low_confidence += 1
            continue
        try:
            rows.append(transform(record))
        except (KeyError, TypeError, ValueError) as exc:
            logger.warning("FIRMS: skipping row: %s | %s", exc, _short(record))
    logger.info(
        "FIRMS: kept %d of %d (%d low-confidence dropped)", len(rows), len(records), low_confidence
    )
    return rows


def _short(record: dict[str, Any]) -> dict[str, Any]:
    return {k: record.get(k) for k in ("latitude", "longitude", "acq_date", "acq_time")}


def fetch_since(since: date, *, today: date | None = None) -> list[EventRow]:
    """Every hotspot from `since` to today, in requests of up to 5 days.

    Used to catch up after missed runs and for backfill. A gap no longer than the
    regular window is one ordinary request.
    """
    today = today or datetime.now(UTC).date()
    oldest = today - timedelta(days=config.RETENTION_DAYS["FIRMS"] - 1)
    since = max(since, oldest)
    if (today - since).days + 1 <= config.FIRMS_DAY_RANGE:
        return fetch()
    rows: list[EventRow] = []
    start = since
    while start <= today:
        days = min(config.FIRMS_MAX_DAYS_PER_REQUEST, (today - start).days + 1)
        rows.extend(fetch(days=days, date=start.isoformat()))
        start += timedelta(days=days)
    logger.info("FIRMS: %d hotspots from %s to %s", len(rows), since, today)
    return rows
