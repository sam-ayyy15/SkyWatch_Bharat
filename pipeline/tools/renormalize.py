"""Re-apply normalize.py to rows already stored, then relink duplicates.

    uv run python -m tools.renormalize            # dry run: report what would change
    uv run python -m tools.renormalize --apply    # write it

Use after a migration adds normalized columns, or after the scope rules or the
boundary files change. Rows now out of scope are deleted; the rest are rewritten in
place. Normalization is idempotent, so running this twice changes nothing the second
time.
"""

from __future__ import annotations

import argparse
import logging
import sys
from collections import Counter
from collections.abc import Callable, Sequence
from typing import Any

import db
import dedupe
from log_setup import setup_logging
from normalize import normalize_aqi, normalize_event

logger = logging.getLogger("renormalize")
PAGE = 1000
SERVER_COLUMNS = {"events": {"created_at", "updated_at", "duplicate_of"},
                  "aqi_readings": {"id", "created_at"}}  # fmt: skip


def read_all(client: Any, table: str, order: str) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    while True:
        batch = (
            client.table(table).select("*").order(order)
            .range(len(rows), len(rows) + PAGE - 1).execute().data
        )  # fmt: skip
        rows.extend(batch)
        if len(batch) < PAGE:
            return rows


def plan(
    rows: Sequence[dict[str, Any]],
    normalize: Callable[[dict[str, Any]], dict[str, Any] | None],
    server_columns: set[str],
    key: str,
) -> tuple[list[dict[str, Any]], list[Any], Counter[str]]:
    """(rows to rewrite, keys to delete, tally)."""
    rewrite, delete, tally = [], [], Counter[str]()
    for row in rows:
        source_fields = {k: v for k, v in row.items() if k not in server_columns}
        out = normalize(source_fields)
        if out is None:
            delete.append(row[key])
            tally["out of scope"] += 1
        elif any(row.get(k) != v for k, v in out.items()):
            rewrite.append(out)
            tally["changed"] += 1
        else:
            tally["unchanged"] += 1
    return rewrite, delete, tally


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Re-normalize stored rows.")
    parser.add_argument("--apply", action="store_true", help="write changes (default: dry run)")
    args = parser.parse_args(argv)
    setup_logging(log_file=False)
    client = db.get_client()

    jobs = [
        ("events", "id", ("id",), normalize_event),
        ("aqi_readings", "id", ("location_id", "parameter", "recorded_at"), normalize_aqi),
    ]
    for table, key, conflict, normalize in jobs:
        rows = read_all(client, table, key)
        rewrite, delete, tally = plan(rows, normalize, SERVER_COLUMNS[table], key)
        logger.info("%s: %d rows: %s", table, len(rows), dict(tally))
        if table == "events" and delete:
            by_source = Counter(str(k).split("-", 1)[0] for k in delete)
            logger.info("events out of scope, by source: %s", dict(by_source))
        if not args.apply:
            continue
        if rewrite:
            db.upsert(client, table, rewrite, conflict)
        for chunk in db.chunks(delete, 200):
            client.table(table).delete().in_(key, list(chunk)).execute()
        logger.info("%s: rewrote %d, deleted %d", table, len(rewrite), len(delete))

    if args.apply:
        dedupe.link_duplicates(client)
    else:
        logger.info("dry run: nothing written; rerun with --apply")
    return 0


if __name__ == "__main__":
    sys.exit(main())
