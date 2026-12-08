"""Check the live Supabase database against the access model in migrations/.

    uv run python -m tools.verify_db

Verifies: both tables exist and are readable with the service key; the publishable
(public) key can read but is refused on insert, update and delete. Exits 1 on any failure.
Writes nothing that persists: the public-key write probes are expected to be rejected.
"""

from __future__ import annotations

import sys
from collections.abc import Callable

from postgrest.exceptions import APIError
from postgrest.types import CountMethod
from supabase import Client, create_client

import config
import db

TABLES = ("events", "aqi_readings", "events_canonical", "pipeline_runs", "source_status")
PERMISSION_DENIED = "42501"  # Postgres insufficient_privilege (revoked grant or RLS)
PROBE_EVENT = {
    "id": "USGS-verify-db-probe", "external_id": "verify-db-probe", "source": "USGS",
    "category": "other", "title": "probe", "severity": "low", "status": "open",
    "started_at": "2026-01-01T00:00:00+00:00", "latitude": 20.0, "longitude": 78.0,
    "geometry": {"type": "Point", "coordinates": [78.0, 20.0]}, "source_url": "https://x",
}  # fmt: skip
PROBE_AQI = {
    "location_id": "verify-db-probe", "parameter": "pm25", "value": 1.0, "unit": "µg/m³",
    "recorded_at": "2026-01-01T00:00:00+00:00",
}  # fmt: skip


def check(label: str, ok: bool, detail: str = "") -> bool:
    print(f"  [{'PASS' if ok else 'FAIL'}] {label}{f' ({detail})' if detail else ''}")
    return ok


def refused(action: Callable[[], object]) -> tuple[bool, str]:
    """True only if Postgres denied the write (42501), or RLS let it touch no rows.

    Any other error (a missing table, a bad column) is not proof of read-only access.
    """
    try:
        result = action()
    except APIError as exc:
        return exc.code == PERMISSION_DENIED, f"{exc.code}: {exc.message}"[:90]
    data = getattr(result, "data", None)
    return (not data), f"returned {data!r}"[:90]


def main() -> int:
    results: list[bool] = []
    service = db.get_client()
    print("service key:")
    for table in TABLES:
        try:
            count = (
                service.table(table).select("*", count=CountMethod.exact, head=True).execute().count
            )
            results.append(check(f"{table} readable", True, f"{count} rows"))
        except Exception as exc:
            results.append(check(f"{table} readable", False, str(exc)[:120]))

    if not config.SUPABASE_PUBLISHABLE_KEY:
        print("publishable key: NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY not set, skipping")
        return 0 if all(results) else 1

    public: Client = create_client(config.SUPABASE_URL, config.SUPABASE_PUBLISHABLE_KEY)
    print("publishable key:")
    for table in TABLES:
        try:
            public.table(table).select("*").limit(1).execute()
            results.append(check(f"{table} readable", True))
        except Exception as exc:
            results.append(check(f"{table} readable", False, str(exc)[:120]))

    probes: list[tuple[str, Callable[[], object]]] = [
        ("events insert refused", lambda: public.table("events").insert(PROBE_EVENT).execute()),
        (
            "events update refused",
            lambda: public.table("events").update({"title": "x"}).neq("id", "").execute(),
        ),
        ("events delete refused", lambda: public.table("events").delete().neq("id", "").execute()),
        (
            "aqi_readings insert refused",
            lambda: public.table("aqi_readings").insert(PROBE_AQI).execute(),
        ),
        (
            "pipeline_runs delete refused",
            lambda: public.table("pipeline_runs").delete().gt("id", 0).execute(),
        ),
    ]
    for label, action in probes:
        ok, why = refused(action)
        results.append(check(label, ok, why))

    # Archives: the bucket must be private, its files unlistable with the public key.
    buckets = {b.id: b for b in service.storage.list_buckets()}
    if "archives" in buckets:
        results.append(check("archives bucket is private", not buckets["archives"].public))
        listed = public.storage.from_("archives").list("events")
        results.append(check("archives unlistable with public key", not listed, f"{listed!r}"[:90]))
    else:
        print("  [SKIP] archives bucket not created yet (python archive.py creates it)")

    print("all checks passed" if all(results) else "SOME CHECKS FAILED")
    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(main())
