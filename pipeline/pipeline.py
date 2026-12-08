"""ETL orchestrator: extract -> validate -> normalize -> dedupe -> load, per source,
then link cross-source duplicates.

    python pipeline.py                  # every source, write to Supabase
    python pipeline.py --source usgs    # one source
    python pipeline.py --dry-run        # fetch and validate, write nothing

Each source runs in isolation: one failing API never stops the others. The exit
code is 1 if any source failed to fetch or load, so CI marks the run failed.
Every stage is idempotent (deterministic ids + upsert), so a rerun is always safe.
"""

from __future__ import annotations

import argparse
import logging
import sys
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

import config
import db
import dedupe as cross_source
import monitor
from fetchers import eonet, firms, gdacs, openaq, usgs
from fetchers.common import to_utc
from log_setup import setup_logging
from normalize import normalize_aqi, normalize_event
from validate import validate_aqi, validate_event

logger = logging.getLogger("pipeline")

Row = Mapping[str, Any]


@dataclass(frozen=True, slots=True)
class SourceSpec:
    name: str
    fetch: Callable[[], Sequence[Row]]
    table: str
    conflict_key: tuple[str, ...]
    validate: Callable[[Row], list[str]]
    normalize: Callable[[Row], Row | None]  # None: out of scope, not loaded


def event_source(name: str, fetch: Callable[[], Sequence[Row]]) -> SourceSpec:
    return SourceSpec(name, fetch, "events", ("id",), validate_event, normalize_event)


def aqi_source(name: str, fetch: Callable[[], Sequence[Row]]) -> SourceSpec:
    key = ("location_id", "parameter", "recorded_at")
    return SourceSpec(name, fetch, "aqi_readings", key, validate_aqi, normalize_aqi)


# Run order: fast sources first; OpenAQ (one request per station) last.
SOURCES: dict[str, SourceSpec] = {
    "usgs": event_source("USGS", usgs.fetch),
    "eonet": event_source("EONET", eonet.fetch),
    "gdacs": event_source("GDACS", gdacs.fetch),
    "firms": event_source("FIRMS", firms.fetch),
    "openaq": aqi_source("OpenAQ", openaq.fetch),
}


@dataclass(slots=True)
class SourceResult:
    source: str
    status: Literal["ok", "failed"] = "ok"
    fetched: int = 0
    invalid: int = 0
    out_of_scope: int = 0
    duplicates: int = 0
    written: int = 0
    duration_s: float = 0.0
    error: str | None = None
    invalid_samples: list[str] = field(default_factory=list)
    finished_at: datetime | None = None


def keep_valid(
    rows: Sequence[Row], validate: Callable[[Row], list[str]], result: SourceResult
) -> list[Row]:
    valid: list[Row] = []
    for row in rows:
        problems = validate(row)
        if problems:
            result.invalid += 1
            message = f"{row.get('id', '?')}: {'; '.join(problems)}"
            if len(result.invalid_samples) < 5:
                result.invalid_samples.append(message)
            logger.warning("%s: dropping invalid row %s", result.source, message)
        else:
            valid.append(row)
    return valid


def keep_in_scope(
    rows: Sequence[Row], normalize: Callable[[Row], Row | None], result: SourceResult
) -> list[Row]:
    normalized = [normalize(row) for row in rows]
    kept = [row for row in normalized if row is not None]
    result.out_of_scope = len(rows) - len(kept)
    return kept


def dedupe(rows: Sequence[Row], key: Sequence[str]) -> list[Row]:
    """One row per conflict key, keeping the last occurrence (the freshest copy)."""
    latest: dict[tuple[Any, ...], Row] = {}
    for row in rows:
        latest[tuple(row[k] for k in key)] = row
    return list(latest.values())


def run_source(spec: SourceSpec, client: Any | None) -> SourceResult:
    """Run one source end to end. client=None is a dry run. Never raises."""
    result = SourceResult(spec.name)
    started = time.monotonic()
    try:
        rows = spec.fetch()
        result.fetched = len(rows)
        valid = keep_valid(rows, spec.validate, result)
        in_scope = keep_in_scope(valid, spec.normalize, result)
        unique = dedupe(in_scope, spec.conflict_key)
        result.duplicates = len(in_scope) - len(unique)
        if client is None:
            logger.info("%s: dry run, %d rows ready for %s", spec.name, len(unique), spec.table)
        else:
            result.written = db.upsert(client, spec.table, unique, spec.conflict_key)
    except Exception as exc:  # isolate the source; the run reports it and exits 1
        result.status, result.error = "failed", f"{type(exc).__name__}: {exc}"
        logger.exception("%s: source failed", spec.name)
    result.duration_s = round(time.monotonic() - started, 2)
    result.finished_at = datetime.now(UTC)
    return result


def link_duplicates(client: Any, lookback_days: int = cross_source.LOOKBACK_DAYS) -> SourceResult:
    """The cross-source dedupe stage, reported like a source. Never raises."""
    result = SourceResult("dedupe")
    started = time.monotonic()
    try:
        result.written = cross_source.link_duplicates(client, lookback_days=lookback_days)
    except Exception as exc:
        result.status, result.error = "failed", f"{type(exc).__name__}: {exc}"
        logger.exception("dedupe: stage failed")
    result.duration_s = round(time.monotonic() - started, 2)
    result.finished_at = datetime.now(UTC)
    return result


def with_firms_catch_up(spec: SourceSpec, client: Any) -> SourceSpec:
    """FIRMS's regular window is 2 days; after missed runs, fetch from the newest
    stored hotspot's day instead (capped at retention), so no gap is left."""
    newest = to_utc(db.newest(client, "events", "started_at", source="FIRMS"))
    today = datetime.now(UTC).date()
    since = newest.date() if newest else today - timedelta(days=config.FIRMS_DAY_RANGE - 1)
    if (today - since).days + 1 > config.FIRMS_DAY_RANGE:
        logger.warning("FIRMS: newest stored hotspot is from %s; catching up", since)
    return replace(spec, fetch=lambda: firms.fetch_since(since, today=today))


def retry_failed_late(
    source_names: Sequence[str],
    specs: Sequence[SourceSpec],
    results: list[SourceResult],
    client: Any | None,
) -> None:
    """Run each failed source in LATE_RETRY_SOURCES once more, after all the others.

    A source that failed on a slow or briefly unavailable API often answers a few
    minutes later. The retry's result replaces the first one."""
    for i, name in enumerate(source_names):
        if results[i].status == "failed" and name in config.LATE_RETRY_SOURCES:
            logger.warning("%s: failed earlier in this run; retrying once", specs[i].name)
            results[i] = run_source(specs[i], client)  # same spec: keeps FIRMS's catch-up


def run(source_names: Sequence[str], *, dry_run: bool = False) -> list[SourceResult]:
    client = None if dry_run else db.get_client()
    results, specs = [], []
    for name in source_names:
        spec = SOURCES[name]
        if name == "firms" and client is not None:
            try:
                spec = with_firms_catch_up(spec, client)
            except Exception:  # fall back to the regular window
                logger.exception("FIRMS: catch-up check failed; using the regular window")
        specs.append(spec)
        results.append(run_source(spec, client))
    retry_failed_late(source_names, specs, results, client)
    if client is not None and any(SOURCES[n].table == "events" for n in source_names):
        results.append(link_duplicates(client))
    for r in results:
        logger.info(
            "summary %-6s %-6s fetched=%d invalid=%d out_of_scope=%d duplicates=%d "
            "written=%d %.1fs%s",
            r.source, r.status, r.fetched, r.invalid, r.out_of_scope, r.duplicates,
            r.written, r.duration_s, f" error={r.error}" if r.error else "",
        )  # fmt: skip
    if client is not None:  # history, freshness, alerts; stale data alerts, not exit 1
        monitor.report(client, "ingest", results)
    return results


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0] if __doc__ else None)
    parser.add_argument(
        "--source", choices=[*SOURCES, "all"], default="all", help="source to run (default: all)"
    )
    parser.add_argument("--dry-run", action="store_true", help="fetch and validate only")
    parser.add_argument("--no-log-file", action="store_true", help="console logging only")
    args = parser.parse_args(argv)

    setup_logging(log_file=not args.no_log_file)
    names = list(SOURCES) if args.source == "all" else [args.source]
    try:
        results = run(names, dry_run=args.dry_run)
    except db.MissingCredentials as exc:
        logger.error("%s", exc)
        return 2
    return 0 if all(r.status == "ok" for r in results) else 1


if __name__ == "__main__":
    sys.exit(main())
