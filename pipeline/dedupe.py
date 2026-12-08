"""Link duplicate events across sources and across runs, without deleting anything.

Within one source, deterministic ids plus upsert already prevent duplicates. This
stage handles the rest, by setting `duplicate_of` on the secondary row (the dashboard
reads only canonical rows, via the events_canonical view):

1. EONET re-publishes GDACS alerts and says so: its `sources` link to the GDACS
   report (eventtype=FL&eventid=1104248). If we hold that GDACS row, it is canonical.
2. EONET's cyclones come from JTWC, GDACS's from its own feed, with different ids and
   names ("Tropical Cyclone Akvan" vs "AKVAN-26"; "01B" vs "ONE-26"). Same storm if
   they start within 2 days and share a name or the EONET track passes within 300 km
   of the GDACS position. GDACS is canonical (it carries the alert level); the EONET
   row keeps the full track for the map.
3. USGS sometimes changes an event's preferred id; the old id stays in the new
   record's `ids` list. In such an alias group, the most recently refreshed row is
   canonical: the stale id is no longer returned, so its row stops being updated.

Every run recomputes the links over the recent window, so they self-correct.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime, timedelta
from typing import Any

from fetchers.common import to_utc
from geo import geojson_points, haversine_km

logger = logging.getLogger(__name__)

Row = Mapping[str, Any]

CANDIDATE_SOURCES = ("USGS", "EONET", "GDACS")  # FIRMS hotspots have no cross-source twin
LOOKBACK_DAYS = 120  # covers the 90-day fetch windows with margin
STORM_MAX_START_GAP = timedelta(days=2)
STORM_MAX_TRACK_KM = 300.0

GDACS_REF = re.compile(r"eventtype=([A-Z]{2})&eventid=(\d+)", re.IGNORECASE)
STORM_WORDS = re.compile(
    r"\b(tropical|cyclone|cyclonic|storm|depression|deep|severe|very|extremely|super)\b"
)
SELECT = "id,source,category,title,started_at,updated_at,geometry,raw,duplicate_of"


def storm_name(title: str) -> str | None:
    """'Tropical Cyclone AKVAN-26' -> 'akvan'; 'Tropical Cyclone 01B' -> '01b'."""
    text = STORM_WORDS.sub(" ", title.lower())
    text = re.sub(r"-\d{2}\b", " ", text)
    words = text.split()
    return words[-1] if words else None


def same_storm(eonet: Row, gdacs: Row) -> bool:
    start_e, start_g = to_utc(eonet["started_at"]), to_utc(gdacs["started_at"])
    if start_e is None or start_g is None or abs(start_e - start_g) > STORM_MAX_START_GAP:
        return False
    if storm_name(eonet["title"]) == storm_name(gdacs["title"]):
        return True
    g_lat, g_lon = next(geojson_points(gdacs["geometry"]), (None, None))
    if g_lat is None or g_lon is None:
        return False
    return any(
        haversine_km(lat, lon, g_lat, g_lon) <= STORM_MAX_TRACK_KM
        for lat, lon in geojson_points(eonet["geometry"])
    )


def find_duplicates(rows: Sequence[Row]) -> dict[str, str]:
    """{duplicate id: canonical id} for the given events."""
    duplicates: dict[str, str] = {}
    gdacs = [r for r in rows if r["source"] == "GDACS"]
    gdacs_ids = {r["id"] for r in gdacs}
    gdacs_storms = [r for r in gdacs if r["category"] == "cyclone"]

    for row in rows:
        if row["source"] != "EONET":
            continue
        for src in (row.get("raw") or {}).get("sources") or []:  # rule 1
            match = GDACS_REF.search(src.get("url") or "")
            if match and (target := f"GDACS-{match[1].upper()}-{match[2]}") in gdacs_ids:
                duplicates[row["id"]] = target
                break
        if row["id"] not in duplicates and row["category"] == "cyclone":  # rule 2
            twin = next((g for g in gdacs_storms if same_storm(row, g)), None)
            if twin:
                duplicates[row["id"]] = twin["id"]

    usgs = [r for r in rows if r["source"] == "USGS"]  # rule 3
    aliases = {
        r["id"]: {a for a in str((r.get("raw") or {}).get("ids") or "").split(",") if a}
        for r in usgs
    }
    for row in usgs:
        own = row["id"].removeprefix("USGS-")
        group = [r for r in usgs if r is row or own in aliases[r["id"]]]
        if len(group) > 1:
            canonical = max(group, key=lambda r: r.get("updated_at") or "")
            if canonical["id"] != row["id"]:
                duplicates[row["id"]] = canonical["id"]
    return duplicates


def _recent(client: Any, since: datetime) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    page = 1000
    while True:
        batch = (
            client.table("events").select(SELECT).in_("source", list(CANDIDATE_SOURCES))
            .gte("started_at", since.isoformat()).order("id")
            .range(len(rows), len(rows) + page - 1).execute().data
        )  # fmt: skip
        rows.extend(batch)
        if len(batch) < page:
            return rows


def link_duplicates(
    client: Any, *, now: datetime | None = None, lookback_days: int = LOOKBACK_DAYS
) -> int:
    """Recompute duplicate_of over recent events; returns the number of rows changed."""
    now = now or datetime.now(UTC)
    rows = _recent(client, now - timedelta(days=lookback_days))
    wanted = find_duplicates(rows)
    changed = 0
    for row in rows:
        target = wanted.get(row["id"])
        if row.get("duplicate_of") != target:
            client.table("events").update({"duplicate_of": target}).eq("id", row["id"]).execute()
            changed += 1
    logger.info(
        "dedupe: %d candidate events, %d duplicates, %d links changed",
        len(rows), len(wanted), changed,
    )  # fmt: skip
    return changed
