"""OpenAQ v3 pollutant concentrations from India's reference monitoring stations.

API: https://docs.openaq.org/  (free key, X-API-Key header; 60 requests/minute)

Two steps: list India's locations (one or two pages), then one `latest` request per
current reference monitor. The bulk /parameters/{id}/latest endpoint would be fewer
requests, but it ignores country and bbox filters (checked Dec 2026).

Values are concentrations in the units OpenAQ reports (µg/m³, ppb, ppm), not AQI.
Only `isMonitor` stations (CPCB and other reference-grade instruments) are kept:
low-cost sensors are not valid input for a CPCB AQI calculation.
"""

from __future__ import annotations

import logging
import time
from datetime import UTC, datetime, timedelta
from typing import Any

import requests

import config
from fetchers.common import float_or_none, to_utc
from fetchers.http import get_with_retry
from models import POLLUTANTS, AqiRow

logger = logging.getLogger(__name__)

BASE = "https://api.openaq.org/v3"
LOCATIONS_PAGE_SIZE = 1000
MAX_LOCATION_PAGES = 10


class OpenAQError(RuntimeError):
    pass


def _headers() -> dict[str, str]:
    return {"X-API-Key": config.OPENAQ_API_KEY or ""}


def _int_header(resp: requests.Response, name: str, default: int) -> int:
    try:
        return int(resp.headers.get(name, default))
    except (TypeError, ValueError):
        return default


def get_paced(url: str, params: dict[str, Any] | None = None) -> requests.Response:
    """GET that stays inside OpenAQ's per-minute limit, using its rate-limit headers:
    when the window's last request is spent, wait for the reset. A 429 waits and
    retries once."""
    resp = get_with_retry("OpenAQ", url, headers=_headers(), params=params, timeout=(15, 60))
    if resp.status_code == 429:
        wait = _int_header(resp, "X-Ratelimit-Reset", 60) + 1
        logger.warning("OpenAQ: rate limited, waiting %ds", wait)
        time.sleep(wait)
        resp = get_with_retry("OpenAQ", url, headers=_headers(), params=params, timeout=(15, 60))
    if _int_header(resp, "X-Ratelimit-Remaining", 1) <= 0:
        time.sleep(_int_header(resp, "X-Ratelimit-Reset", 60) + 1)
    return resp


def _last_seen(location: dict[str, Any]) -> datetime | None:
    return to_utc((location.get("datetimeLast") or {}).get("utc"))


def list_locations() -> list[dict[str, Any]]:
    """Every OpenAQ location in India. Failures propagate: no locations, no source."""
    locations: list[dict[str, Any]] = []
    for page in range(1, MAX_LOCATION_PAGES + 1):
        resp = get_paced(
            f"{BASE}/locations",
            {"countries_id": config.OPENAQ_COUNTRY_ID, "limit": LOCATIONS_PAGE_SIZE, "page": page},
        )
        resp.raise_for_status()
        batch = resp.json().get("results") or []
        locations.extend(batch)
        if len(batch) < LOCATIONS_PAGE_SIZE:
            break
    return locations


def select_locations(locations: list[dict[str, Any]], *, now: datetime) -> list[dict[str, Any]]:
    """Current, fixed, reference-grade monitors inside the India box, freshest first."""
    cutoff = now - timedelta(hours=config.OPENAQ_MAX_AGE_HOURS)
    bbox = config.INDIA_BBOX
    chosen = []
    for loc in locations:
        coords = loc.get("coordinates") or {}
        lat, lon = float_or_none(coords.get("latitude")), float_or_none(coords.get("longitude"))
        seen = _last_seen(loc)
        if not loc.get("isMonitor") or loc.get("isMobile") or seen is None or seen < cutoff:
            continue
        if lat is None or lon is None:
            continue
        if not (bbox["south"] <= lat <= bbox["north"] and bbox["west"] <= lon <= bbox["east"]):
            continue
        chosen.append(loc)
    chosen.sort(key=lambda loc: _last_seen(loc) or cutoff, reverse=True)
    return chosen[: config.OPENAQ_MAX_LOCATIONS]


def readings_for(
    location: dict[str, Any], latest: list[dict[str, Any]], *, now: datetime
) -> list[AqiRow]:
    """aqi_readings rows from one location's /latest results."""
    sensors = {
        s["id"]: ((s.get("parameter") or {}).get("name"), (s.get("parameter") or {}).get("units"))
        for s in location.get("sensors") or []
    }
    cutoff = now - timedelta(hours=config.OPENAQ_MAX_AGE_HOURS)
    coords = location.get("coordinates") or {}
    rows: list[AqiRow] = []
    for item in latest:
        parameter, unit = sensors.get(item.get("sensorsId"), (None, None))
        value = float_or_none(item.get("value"))
        recorded = to_utc((item.get("datetime") or {}).get("utc"))
        if parameter not in POLLUTANTS or not unit or value is None or recorded is None:
            continue
        if value < 0 or recorded < cutoff:  # sensor fault codes; stale values
            continue
        rows.append({
            "location_id": str(location["id"]),
            "location_name": location.get("name") or None,
            "city": location.get("locality") or None,
            "latitude": float_or_none(coords.get("latitude")),
            "longitude": float_or_none(coords.get("longitude")),
            "parameter": parameter,  # checked against POLLUTANTS above
            "value": value,
            "unit": unit,
            "recorded_at": recorded.isoformat(),
        })  # fmt: skip
    return rows


def fetch(*, now: datetime | None = None) -> list[AqiRow]:
    if not config.OPENAQ_API_KEY:
        raise OpenAQError("OPENAQ_API_KEY is not set")
    now = now or datetime.now(UTC)
    all_locations = list_locations()
    locations = select_locations(all_locations, now=now)
    logger.info(
        "OpenAQ: %d India locations, %d current reference monitors to poll",
        len(all_locations), len(locations),
    )  # fmt: skip

    rows: list[AqiRow] = []
    failures = 0
    for loc in locations:
        try:
            resp = get_paced(f"{BASE}/locations/{loc['id']}/latest")
            resp.raise_for_status()
            rows.extend(readings_for(loc, resp.json().get("results") or [], now=now))
        except (requests.RequestException, ValueError, KeyError) as exc:
            failures += 1
            logger.warning("OpenAQ: location %s failed: %s", loc.get("id"), exc)
    if locations and failures == len(locations):
        raise OpenAQError(f"all {failures} location requests failed")
    logger.info(
        "OpenAQ: %d readings from %d stations (%d failed)",
        len(rows), len(locations) - failures, failures,
    )  # fmt: skip
    return rows
