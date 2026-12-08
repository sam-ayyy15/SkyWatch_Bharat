"""Archive rows past retention to SQLite in private Supabase Storage, then delete them.

    python archive.py --dry-run   # what would be archived; nothing written or deleted
    python archive.py             # archive, verify, delete
    python archive.py --fetch events/2026-11   # download one archive file to ./archive/

Retention per source is config.RETENTION_DAYS. Archives are monthly SQLite files, one
per table, gzip-compressed, in the private `archives` bucket:

    archives/events/2026-11.sqlite.gz        (by started_at month)
    archives/aqi_readings/2026-11.sqlite.gz  (by recorded_at month)

The runner's disk is temporary, so for every month touched the archive file is
restored from Storage, the rows are merged into it (INSERT OR REPLACE, so a rerun is
harmless), it is uploaded, and the upload is downloaded again and compared byte for
byte. Rows are deleted from Supabase only after that check passes, by id, so a row
that arrives while the archive runs is never deleted unarchived.

Which events are past retention: an event's last activity (closed_at, else
started_at) is older than its source's retention, and it is closed, or a FIRMS
detection (an instant, never "closed"), or it started over twice the retention ago
(a long-open event the source never closed). Ongoing events stay.

Archive and pipeline runs must not overlap; the GitHub Actions workflows share one
concurrency group for this.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import logging
import sqlite3
import sys
import tempfile
from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, Protocol

import config
import db
import monitor
from fetchers.common import to_utc
from log_setup import setup_logging

logger = logging.getLogger("archive")

Row = dict[str, Any]

BUCKET = "archives"
MAX_ARCHIVE_BYTES = 45 * 1024 * 1024  # Supabase free tier refuses files over 50 MB
PAGE = 1000  # PostgREST's max rows per request
DELETE_BATCH = {"events": 100, "aqi_readings": 500}  # ids per DELETE (URL length)

# Every column of each table (tests/test_schema_contract.py checks these against the
# migrations). A column added later is added to older archive files when they are
# next restored.
EVENT_COLUMNS = (
    "id", "external_id", "source", "category", "title", "description", "severity",
    "severity_value", "severity_unit", "status", "started_at", "closed_at", "latitude",
    "longitude", "place_name", "geometry", "source_url", "raw", "created_at",
    "updated_at", "state", "district", "india_distance_km", "duplicate_of",
)  # fmt: skip
AQI_COLUMNS = (
    "id", "location_id", "location_name", "city", "latitude", "longitude", "parameter",
    "value", "unit", "recorded_at", "created_at", "source_value", "source_unit", "state",
    "district",
)  # fmt: skip


@dataclass(frozen=True, slots=True)
class Table:
    name: str
    columns: tuple[str, ...]
    time_column: str  # partitions files by month; retention is measured on it
    key: str = "id"


EVENTS = Table("events", EVENT_COLUMNS, "started_at")
AQI = Table("aqi_readings", AQI_COLUMNS, "recorded_at")


class ArchiveError(RuntimeError):
    pass


class Store(Protocol):
    """Where archive files live: Supabase Storage in production, a dict in tests."""

    def get(self, path: str) -> bytes | None: ...
    def put(self, path: str, data: bytes) -> None: ...


# ---------------------------------------------------------------------------
# Which rows are past retention
# ---------------------------------------------------------------------------
def is_expired(row: Mapping[str, Any], cutoff: datetime, hard_cutoff: datetime) -> bool:
    started = to_utc(row["started_at"])
    last_seen = to_utc(row.get("closed_at")) or started
    if started is None or last_seen is None or last_seen >= cutoff:
        return False
    return row.get("status") == "closed" or row["source"] == "FIRMS" or started < hard_cutoff


def _select_older(client: Any, table: Table, cutoff: datetime, **equals: str) -> list[Row]:
    rows: list[Row] = []
    while True:
        query = client.table(table.name).select("*").lt(table.time_column, cutoff.isoformat())
        for column, value in equals.items():
            query = query.eq(column, value)
        page = query.order(table.key).range(len(rows), len(rows) + PAGE - 1).execute().data
        rows.extend(page)
        if len(page) < PAGE:
            return rows


def expired_events(client: Any, now: datetime) -> list[Row]:
    expired: list[Row] = []
    for source in ("USGS", "EONET", "GDACS", "FIRMS"):
        days = config.RETENTION_DAYS[source]
        cutoff, hard_cutoff = now - timedelta(days=days), now - timedelta(days=2 * days)
        candidates = _select_older(client, EVENTS, cutoff, source=source)
        expired += [r for r in candidates if is_expired(r, cutoff, hard_cutoff)]
    return expired


def expired_aqi(client: Any, now: datetime) -> list[Row]:
    return _select_older(client, AQI, now - timedelta(days=config.RETENTION_DAYS["OpenAQ"]))


def by_month(rows: Iterable[Mapping[str, Any]], table: Table) -> dict[str, list[Mapping[str, Any]]]:
    months: dict[str, list[Mapping[str, Any]]] = defaultdict(list)
    for row in rows:
        when = to_utc(row[table.time_column])
        assert when is not None  # the column is NOT NULL
        months[f"{when:%Y-%m}"].append(row)
    return dict(sorted(months.items()))


# ---------------------------------------------------------------------------
# SQLite archive files
# ---------------------------------------------------------------------------
def _ensure_schema(conn: sqlite3.Connection, table: Table) -> None:
    columns = ", ".join(
        f"{c} {'PRIMARY KEY' if c == table.key else ''}".strip() for c in table.columns
    )
    conn.execute(f"CREATE TABLE IF NOT EXISTS {table.name} ({columns}, archived_at TEXT)")
    present = {r[1] for r in conn.execute(f"PRAGMA table_info({table.name})")}
    for column in table.columns:
        if column not in present:  # a column added to Supabase since this file was made
            conn.execute(f"ALTER TABLE {table.name} ADD COLUMN {column}")


def _cell(value: Any) -> Any:
    return json.dumps(value, ensure_ascii=False) if isinstance(value, dict | list) else value


def merge(
    archive: bytes | None, table: Table, rows: Sequence[Mapping[str, Any]], now: datetime
) -> bytes:
    """The archive file with `rows` merged in, gzip-compressed. Raises ArchiveError if
    a row is not readable back from the result."""
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "archive.sqlite"
        if archive is not None:
            path.write_bytes(gzip.decompress(archive))
        conn = sqlite3.connect(path)
        try:
            _ensure_schema(conn, table)
            names = [*table.columns, "archived_at"]
            sql = (
                f"INSERT OR REPLACE INTO {table.name} ({', '.join(names)}) "
                f"VALUES ({', '.join('?' for _ in names)})"
            )
            stamp = now.isoformat()
            conn.executemany(
                sql, ([*(_cell(r.get(c)) for c in table.columns), stamp] for r in rows)
            )
            conn.commit()
            stored = {r[0] for r in conn.execute(f"SELECT {table.key} FROM {table.name}")}
            missing = [r[table.key] for r in rows if r[table.key] not in stored]
            if missing:
                raise ArchiveError(f"{len(missing)} rows missing after merge, e.g. {missing[:3]}")
            conn.execute("VACUUM")
        finally:
            conn.close()
        return gzip.compress(path.read_bytes(), compresslevel=9, mtime=0)


def count_rows(archive: bytes, table: str) -> int:
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "a.sqlite"
        path.write_bytes(gzip.decompress(archive))
        conn = sqlite3.connect(path)
        try:
            return int(conn.execute(f"SELECT count(*) FROM {table}").fetchone()[0])
        finally:
            conn.close()


# ---------------------------------------------------------------------------
# One month: restore, merge, upload, verify, then delete
# ---------------------------------------------------------------------------
@dataclass(slots=True)
class PartitionResult:
    path: str
    rows: int
    archive_rows: int = 0
    archive_bytes: int = 0
    deleted: int = 0
    error: str | None = None


def archive_partition(
    client: Any | None, store: Store, table: Table, month: str,
    rows: Sequence[Mapping[str, Any]], now: datetime,
) -> PartitionResult:  # fmt: skip
    path = f"{table.name}/{month}.sqlite.gz"
    result = PartitionResult(path, len(rows))
    previous = store.get(path)  # restore first: the file holds every earlier run's rows
    merged = merge(previous, table, rows, now)
    result.archive_rows, result.archive_bytes = count_rows(merged, table.name), len(merged)
    if previous is not None and result.archive_rows < count_rows(previous, table.name):
        raise ArchiveError(f"{path}: merged archive has fewer rows than the stored one")
    if len(merged) > MAX_ARCHIVE_BYTES:
        raise ArchiveError(f"{path}: {len(merged) / 1e6:.1f} MB exceeds the upload limit")
    if client is None:  # dry run
        return result

    store.put(path, merged)
    uploaded = store.get(path)
    if uploaded is None or hashlib.sha256(uploaded).digest() != hashlib.sha256(merged).digest():
        raise ArchiveError(f"{path}: the uploaded file does not match; rows not deleted")

    ids = [row[table.key] for row in rows]
    for batch in db.chunks(ids, DELETE_BATCH[table.name]):
        client.table(table.name).delete().in_(table.key, list(batch)).execute()
        result.deleted += len(batch)
    return result


def run(
    client: Any, store: Store, *, dry_run: bool, now: datetime | None = None
) -> list[PartitionResult]:
    now = now or datetime.now(UTC)
    results: list[PartitionResult] = []
    for table, rows in ((EVENTS, expired_events(client, now)), (AQI, expired_aqi(client, now))):
        logger.info("%s: %d rows past retention", table.name, len(rows))
        for month, part in by_month(rows, table).items():
            try:
                results.append(
                    archive_partition(None if dry_run else client, store, table, month, part, now)
                )
            except Exception as exc:  # one bad month must not stop the others
                logger.exception("%s %s: archive failed", table.name, month)
                results.append(PartitionResult(f"{table.name}/{month}", len(part), error=str(exc)))
    return results


def prune_run_history(client: Any, now: datetime) -> int:
    """Delete pipeline_runs rows past RUN_HISTORY_DAYS (run history is not archived)."""
    cutoff = (now - timedelta(days=config.RUN_HISTORY_DAYS)).isoformat()
    try:
        data = client.table("pipeline_runs").delete().lt("finished_at", cutoff).execute().data
    except Exception as exc:  # e.g. migration 003 not applied yet
        logger.warning("run history not pruned: %s", exc)
        return 0
    return len(data or [])


# ---------------------------------------------------------------------------
# Supabase Storage
# ---------------------------------------------------------------------------
@dataclass
class SupabaseStore:
    client: Any
    bucket: str = BUCKET
    _listed: dict[str, set[str]] = field(default_factory=dict)

    def ensure_private_bucket(self, *, create: bool = True) -> None:
        buckets = {b.id: b for b in self.client.storage.list_buckets()}
        if self.bucket not in buckets and create:
            self.client.storage.create_bucket(self.bucket, options={"public": False})
            logger.info("created private storage bucket %r", self.bucket)
        elif buckets[self.bucket].public:
            raise ArchiveError(f"bucket {self.bucket!r} is public; archives must be private")

    def _exists(self, path: str) -> bool:
        folder, name = path.rsplit("/", 1)
        files = self.client.storage.from_(self.bucket).list(folder, {"limit": 1000})
        return name in {f["name"] for f in files}

    def get(self, path: str) -> bytes | None:
        # Existence is checked by listing, never inferred from a failed download: a
        # transient error read as "no file yet" would overwrite the archive.
        if not self._exists(path):
            return None
        return bytes(self.client.storage.from_(self.bucket).download(path))

    def put(self, path: str, data: bytes) -> None:
        self.client.storage.from_(self.bucket).upload(
            path, data, {"content-type": "application/gzip", "upsert": "true"}
        )


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Archive and delete rows past retention.")
    parser.add_argument("--dry-run", action="store_true", help="report only")
    parser.add_argument("--fetch", metavar="TABLE/YYYY-MM", help="download one archive file")
    parser.add_argument("--no-log-file", action="store_true")
    args = parser.parse_args(argv)
    setup_logging(log_file=not args.no_log_file)

    try:
        client = db.get_client()
    except db.MissingCredentials as exc:
        logger.error("%s", exc)
        return 2
    store = SupabaseStore(client)

    if args.fetch:
        data = store.get(f"{args.fetch}.sqlite.gz")
        if data is None:
            logger.error("no archive file %s", args.fetch)
            return 1
        out = Path("archive") / f"{args.fetch.replace('/', '_')}.sqlite"
        out.parent.mkdir(exist_ok=True)
        out.write_bytes(gzip.decompress(data))
        logger.info("wrote %s", out)
        return 0

    store.ensure_private_bucket(create=not args.dry_run)
    started = datetime.now(UTC)
    results = run(client, store, dry_run=args.dry_run)
    if not args.dry_run:
        pruned = prune_run_history(client, started)
        errors = [f"{r.path}: {r.error}" for r in results if r.error]
        total = monitor.StageResult(
            "archive", "failed" if errors else "ok", fetched=sum(r.rows for r in results),
            written=sum(r.deleted for r in results) + pruned,
            duration_s=round((datetime.now(UTC) - started).total_seconds(), 2),
            error="; ".join(errors) or None,
        )  # fmt: skip
        monitor.report(client, "archive", [total])
    for r in results:
        logger.info(
            "summary %-32s rows=%d archive_rows=%d size=%.2fMB deleted=%d%s",
            r.path, r.rows, r.archive_rows, r.archive_bytes / 1e6, r.deleted,
            f" error={r.error}" if r.error else "",
        )  # fmt: skip
    if not results:
        logger.info("nothing past retention")
    if args.dry_run:
        logger.info("dry run: nothing uploaded or deleted")
    return 1 if any(r.error for r in results) else 0


if __name__ == "__main__":
    sys.exit(main())
