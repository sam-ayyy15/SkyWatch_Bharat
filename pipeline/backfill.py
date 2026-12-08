"""Historical backfill: load past events through the regular pipeline path.

    python backfill.py                      # every backfillable source, full retention
    python backfill.py --source usgs --days 120
    python backfill.py --dry-run            # fetch, validate, normalize; write nothing

Each source's history is fetched in windows its API accepts. Every window goes through
the same validate -> normalize -> dedupe -> upsert path as a scheduled run, so a
backfilled row is identical to one loaded live and a rerun is harmless. The default
depth is the source's retention (config.RETENTION_DAYS): older rows would only be
archived and deleted again.

| Source | History via                 | Window |
|--------|-----------------------------|--------|
| USGS   | starttime/endtime           | 30 days (stays far below the 500-row page) |
| EONET  | start/end                   | 90 days |
| GDACS  | fromDate/toDate             | 90 days |
| FIRMS  | dated area request (NRT)    | 5 days (the API's maximum) |

OpenAQ is not backfilled. Its history endpoints work per sensor (~2,800 in India's
reference network), which at 60 requests/minute is hours of requests and hundreds of
thousands of hourly rows, beyond the free-tier budgets. Its history accrues from the
scheduled runs instead.
"""

from __future__ import annotations

import argparse
import logging
import sys
from collections.abc import Callable, Iterator, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import UTC, date, datetime, timedelta
from functools import partial
from typing import Any

import config
import db
from fetchers import eonet, firms, gdacs, usgs
from log_setup import setup_logging
from pipeline import SOURCES, SourceResult, link_duplicates, run_source

logger = logging.getLogger("backfill")


@dataclass(frozen=True, slots=True)
class Backfill:
    source: str  # key in pipeline.SOURCES
    window_days: int
    fetch_window: Callable[[date, date], Sequence[Mapping[str, Any]]]  # (first, last day)


def _iso(day: date) -> str:
    return day.isoformat()


BACKFILLS: dict[str, Backfill] = {
    # USGS reads a bare end date as 00:00, so the end is the next day.
    "usgs": Backfill("usgs", 30, lambda a, b: usgs.fetch(_iso(a), _iso(b + timedelta(days=1)))),
    "eonet": Backfill("eonet", 90, lambda a, b: eonet.fetch(_iso(a), _iso(b))),
    "gdacs": Backfill("gdacs", 90, lambda a, b: gdacs.fetch(_iso(a), _iso(b))),
    "firms": Backfill("firms", 365, lambda a, b: firms.fetch_since(a, today=b)),
}


def windows(first: date, last: date, size_days: int) -> Iterator[tuple[date, date]]:
    """Consecutive [start, end] day ranges covering first..last, newest first."""
    end = last
    while end >= first:
        start = max(first, end - timedelta(days=size_days - 1))
        yield start, end
        end = start - timedelta(days=1)


def backfill(
    name: str, days: int | None, *, client: object | None, today: date | None = None
) -> list[SourceResult]:
    plan = BACKFILLS[name]
    spec = SOURCES[name]
    today = today or datetime.now(UTC).date()
    depth = days or config.RETENTION_DAYS[spec.name]
    first = today - timedelta(days=depth - 1)
    results = []
    for start, end in windows(first, today, plan.window_days):
        logger.info("%s: backfilling %s to %s", spec.name, start, end)
        chunk = replace(spec, fetch=partial(plan.fetch_window, start, end))
        result = run_source(chunk, client)
        result.source = f"{spec.name} {start}..{end}"
        results.append(result)
    return results


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Backfill historical events.")
    parser.add_argument("--source", choices=[*BACKFILLS, "all"], default="all")
    parser.add_argument("--days", type=int, help="how far back (default: retention)")
    parser.add_argument("--dry-run", action="store_true", help="fetch and validate only")
    args = parser.parse_args(argv)
    setup_logging()

    names = list(BACKFILLS) if args.source == "all" else [args.source]
    try:
        client = None if args.dry_run else db.get_client()
    except db.MissingCredentials as exc:
        logger.error("%s", exc)
        return 2

    results: list[SourceResult] = []
    for name in names:
        results.extend(backfill(name, args.days, client=client))
    if client is not None:  # link over the whole backfilled depth, not the usual 120 days
        results.append(link_duplicates(client, max(config.RETENTION_DAYS.values()) + 1))

    for r in results:
        logger.info(
            "summary %-28s %-6s fetched=%d invalid=%d out_of_scope=%d written=%d%s",
            r.source, r.status, r.fetched, r.invalid, r.out_of_scope, r.written,
            f" error={r.error}" if r.error else "",
        )  # fmt: skip
    failed = [r.source for r in results if r.status != "ok"]
    if failed:
        logger.error("failed windows (rerun to retry; reruns are safe): %s", failed)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
