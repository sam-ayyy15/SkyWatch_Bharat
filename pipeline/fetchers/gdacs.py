"""GDACS disaster alerts affecting India: tropical cyclones, floods, droughts, volcanoes.

API: https://www.gdacs.org/gdacsapi/  (no key)
Supports historical queries (fromDate/toDate), so backfill reuses fetch().

Quirks (observed Dec 2026):
- `country=IND` also matches Indonesia; we keep only events whose affectedcountries
  include IND.
- At most 100 features per page; past the last page it answers 204 No Content.
- Earthquakes (EQ) and wildfires (WF) are not requested: USGS and FIRMS/EONET are
  this platform's sources for those, and GDACS would duplicate them.
"""

from __future__ import annotations

import logging
import time
from datetime import UTC, datetime, timedelta
from typing import Any

import requests

from config import GDACS_HTTP_RETRY_WAITS_S, GDACS_LOOKBACK_DAYS, GDACS_TIMEOUT_S
from fetchers.common import float_or_none, to_utc
from fetchers.http import get_with_retry
from models import Category, EventRow, Severity

logger = logging.getLogger(__name__)

ENDPOINT = "https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH"
PAGE_SIZE = 100
MAX_PAGES = 20  # runaway guard; India's 90 days is one page

CATEGORY_MAP: dict[str, Category] = {
    "TC": "cyclone",
    "FL": "flood",
    "DR": "drought",
    "VO": "volcano",  # Barren Island, Andamans
}
# GDACS alert level -> severity. Any GDACS alert is already a screened disaster, so
# Green is not "low".
SEVERITY_MAP: dict[str, Severity] = {"Green": "medium", "Orange": "high", "Red": "extreme"}


def build_params(
    start: str | None = None, end: str | None = None, *, now: datetime | None = None
) -> dict[str, Any]:
    now = now or datetime.now(UTC)
    return {
        "eventlist": ";".join(CATEGORY_MAP),
        "alertlevel": "Green;Orange;Red",
        "country": "IND",
        "fromDate": start or (now - timedelta(days=GDACS_LOOKBACK_DAYS)).strftime("%Y-%m-%d"),
        "toDate": end or now.strftime("%Y-%m-%d"),
        "pageSize": PAGE_SIZE,
    }


def affects_india(props: dict[str, Any]) -> bool:
    countries = props.get("affectedcountries") or []
    if countries:
        return any((c or {}).get("iso3") == "IND" for c in countries)
    return bool(props.get("iso3") == "IND")


def transform(feature: dict[str, Any]) -> EventRow | None:
    """One GDACS feature to an `events` row; None if not ours or not India's."""
    props = feature["properties"]
    event_type = props.get("eventtype")
    if event_type not in CATEGORY_MAP or not affects_india(props):
        return None
    started = to_utc(props.get("fromdate"))
    if started is None:
        raise ValueError("missing fromdate")
    ended = to_utc(props.get("todate"))
    # GDACS marks a finished event with iscurrent = "false" (a string).
    closed = str(props.get("iscurrent", "")).strip().lower() == "false"
    lon, lat = (float(c) for c in feature["geometry"]["coordinates"][:2])

    sev = props.get("severitydata") or {}
    unit = (sev.get("severityunit") or "").strip() or None
    value = float_or_none(sev.get("severity"))
    if not unit or not value:  # floods report "Magnitude 0" with no unit: no measure
        value, unit = None, None
    alert = props.get("alertlevel") or "Green"
    external_id = f"{event_type}-{props['eventid']}"

    raw = {k: v for k, v in props.items() if k not in ("htmldescription", "icon", "iconoverall")}
    return {
        "id": f"GDACS-{external_id}",
        "external_id": external_id,
        "source": "GDACS",
        "category": CATEGORY_MAP[event_type],
        "title": props.get("name") or props.get("eventname") or f"GDACS {event_type} event",
        "description": (
            f"GDACS {alert} alert (score {props.get('alertscore', 'n/a')}). "
            f"{(sev.get('severitytext') or '').strip()}".strip()
        ),
        "severity": SEVERITY_MAP.get(alert, "medium"),
        "severity_value": value,
        "severity_unit": unit,
        "status": "closed" if closed else "open",
        "started_at": started.isoformat(),
        "closed_at": (max(ended, started).isoformat() if ended else started.isoformat())
        if closed
        else None,
        "latitude": lat,
        "longitude": lon,
        "place_name": props.get("country") or None,
        "geometry": {"type": "Point", "coordinates": [lon, lat]},
        "source_url": (props.get("url") or {}).get("report") or "https://www.gdacs.org/",
        "raw": raw,
    }


def _get_page(params: dict[str, Any]) -> requests.Response:
    """One page. HTTP errors are retried after growing waits: they are usually a slow
    uncached search that GDACS finishes and caches meanwhile (config)."""
    resp = get_with_retry("GDACS", ENDPOINT, params=params, timeout=GDACS_TIMEOUT_S)
    for wait in GDACS_HTTP_RETRY_WAITS_S:
        if resp.status_code < 400:
            break
        logger.warning(
            "GDACS: HTTP %d on page %s, retrying in %ds",
            resp.status_code, params["pageNumber"], wait,
        )  # fmt: skip
        time.sleep(wait)
        resp = get_with_retry("GDACS", ENDPOINT, params=params, timeout=GDACS_TIMEOUT_S)
    resp.raise_for_status()
    return resp


def fetch(
    start: str | None = None, end: str | None = None, *, now: datetime | None = None
) -> list[EventRow]:
    params = build_params(start, end, now=now)
    logger.info(
        "GDACS: fetching %s from=%s to=%s",
        params["eventlist"],
        params["fromDate"],
        params["toDate"],
    )
    features: list[dict[str, Any]] = []
    for page in range(1, MAX_PAGES + 1):
        resp = _get_page({**params, "pageNumber": page})
        if resp.status_code == 204 or not resp.content:
            break
        batch = resp.json().get("features") or []
        features.extend(batch)
        if len(batch) < PAGE_SIZE:
            break
    else:
        logger.warning("GDACS: stopped at the %d-page guard; results may be cut off", MAX_PAGES)
    logger.info("GDACS: received %d features", len(features))

    rows: list[EventRow] = []
    for feature in features:
        try:
            row = transform(feature)
        except (KeyError, IndexError, TypeError, ValueError) as exc:
            logger.warning("GDACS: skipping feature: %s", exc)
            continue
        if row is not None:
            rows.append(row)
    logger.info("GDACS: kept %d of %d features (India, %s)", len(rows), len(features),
                "/".join(CATEGORY_MAP))  # fmt: skip
    return rows
