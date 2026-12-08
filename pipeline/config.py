"""Pipeline configuration: environment variables and fixed source settings.

Secrets come from the environment (a local .env, or GitHub Secrets in Actions).
Nothing here is ever sent to the browser.
"""

from __future__ import annotations

import os

from dotenv import load_dotenv

load_dotenv()

# The project URL is public; accept the frontend's name for it too, so one .env works.
SUPABASE_URL = (
    (os.getenv("SUPABASE_URL") or os.getenv("NEXT_PUBLIC_SUPABASE_URL") or "").strip().rstrip("/")
)
# Publishable (anon) key: used only by tools/verify_db.py to prove the public role is
# read-only. The pipeline itself writes with the service key.
SUPABASE_PUBLISHABLE_KEY = os.getenv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "").strip()
SUPABASE_SERVICE_KEY = os.getenv("SUPABASE_SERVICE_KEY", "").strip()
FIRMS_MAP_KEY = os.getenv("FIRMS_MAP_KEY", "").strip() or None
OPENAQ_API_KEY = os.getenv("OPENAQ_API_KEY", "").strip() or None

# Sent with every request so API operators can identify the client.
# Deliberately generic: no personal contact details.
USER_AGENT = "SkyWatchBharat-ETL/0.1"

# India bounding box for source queries. South is 6.5 N so the Nicobar Islands, one
# of India's most seismically active areas, are inside it. The box also takes in parts
# of neighbouring countries; normalize.py then places each row against India's
# boundary (SCOPE_KM below).
INDIA_BBOX = {"west": 68.1, "south": 6.5, "east": 97.5, "north": 37.1}

# USGS earthquakes
USGS_MIN_MAGNITUDE = 4.0
USGS_LOOKBACK_DAYS = 90  # each run re-reads 90 days, so missed runs self-heal
USGS_PAGE_LIMIT = 500  # well above the ~50-150 M4+ India-box quakes per 90 days

# NASA EONET natural events (no key)
EONET_LOOKBACK_DAYS = 90

# GDACS disaster alerts (no key). Its search API is slow on uncached queries
# (8-15 s, sometimes past 30 s), so the read timeout is long.
GDACS_LOOKBACK_DAYS = 90
GDACS_TIMEOUT_S = (15, 90)  # (connect, read)
# GDACS answers an uncached search slowly (1-70 s seen); on some network paths a slow
# answer comes back as HTTP 400 after ~30 s. It keeps computing and caches the result,
# so retries after a wait usually get a fast answer.
GDACS_HTTP_RETRY_WAITS_S = (30, 60, 90)
# Sources retried once more at the end of a run if they failed (by then a slow
# source's cache is warm). OpenAQ is not: one run of it takes ~8 minutes.
LATE_RETRY_SOURCES = frozenset({"usgs", "eonet", "gdacs", "firms"})

# NASA FIRMS fire hotspots (key). VIIRS NOAA-20 near-real-time, 375 m pixels.
# A 2-day window: NOAA-20 crosses India around 06:00-08:00 UTC, so a run before then
# still needs yesterday's pass. The API allows 1-5 days per request.
FIRMS_PRODUCT = "VIIRS_NOAA20_NRT"
FIRMS_DAY_RANGE = 2
FIRMS_MIN_CONFIDENCE = ("n", "h")  # VIIRS: l(ow) n(ominal) h(igh); low is mostly false alarms

# OpenAQ v3 air quality (key). Rate limit: 60 requests/minute, 2,000/hour.
OPENAQ_COUNTRY_ID = 9  # India
# CPCB feeds reach OpenAQ in batches that can lag 48-72 h, so a
# reading counts as current for 96 h.
OPENAQ_MAX_AGE_HOURS = 96
# One request per station: 500 is ~9 minutes at the rate limit, covering every
# reporting reference monitor in India (~475 in Dec 2026).
OPENAQ_MAX_LOCATIONS = 500

# Geographic scope (normalize.py). Each row is placed against India's official
# boundary (geoBoundaries, data/README.md) and kept if it is within its source's
# distance of India. None: no distance limit.
#   FIRMS, OpenAQ: inside India only; their purpose is India's fires and air.
#   USGS, EONET: 100 km: quakes felt in India.
#   GDACS: no limit; it already lists India among the affected countries.
SCOPE_KM: dict[str, float | None] = {
    "FIRMS": 0.0, "OpenAQ": 0.0, "USGS": 100.0, "EONET": 100.0, "GDACS": None,
}  # fmt: skip
# Per-category overrides, applied before SCOPE_KM: a cyclone's rain, wind and surge
# reach far inland and along the coast, so a storm whose track came within 300 km is
# kept (e.g. Akvan, Nov 2026: JTWC's track ended 138 km off Andhra Pradesh).
CATEGORY_SCOPE_KM: dict[str, float | None] = {"cyclone": 300.0, "storm": 300.0}
# A point this close outside the (simplified) outline counts as inside and is placed in
# the nearest district: coastal pixels and border stations.
COAST_TOLERANCE_KM = 2.0

# Retention in Supabase, in days (by started_at / recorded_at). Older rows are archived
# to SQLite and then deleted (archive.py). Backfill goes back this far, no further:
# older rows would only be deleted again. FIRMS is 30 days to stay inside Supabase's
# free 500 MB through the Oct-Nov crop-burning peak, GDACS 365 because without GDACS
# earthquakes it is ~40 rows a year, and AQI 30 so the dashboard has a month of
# pollutant trends.
RETENTION_DAYS: dict[str, int] = {
    "USGS": 365, "EONET": 365, "GDACS": 365, "FIRMS": 30, "OpenAQ": 30,
}  # fmt: skip
RUN_HISTORY_DAYS = 180  # pipeline_runs rows kept (no archive: it is ops data)
FIRMS_MAX_DAYS_PER_REQUEST = 5  # the area API answers 400 to a larger day range
