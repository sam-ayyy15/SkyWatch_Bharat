"""Supabase access for the pipeline: a service-role client and batched upserts.

The service-role key bypasses Row Level Security. It lives only in the pipeline's
environment (.env locally, GitHub Secrets in Actions), never in the frontend.
"""

from __future__ import annotations

import logging
from collections.abc import Iterator, Mapping, Sequence
from typing import Any, TypeVar

from supabase import Client, create_client

import config

logger = logging.getLogger(__name__)

# Keeps each request well inside Supabase's payload limits.
BATCH_SIZE = 500

T = TypeVar("T")


class MissingCredentials(RuntimeError):
    pass


def get_client() -> Client:
    if not (config.SUPABASE_URL and config.SUPABASE_SERVICE_KEY):
        raise MissingCredentials(
            "SUPABASE_URL and SUPABASE_SERVICE_KEY must be set (see .env.example), "
            "or run with --dry-run"
        )
    return create_client(config.SUPABASE_URL, config.SUPABASE_SERVICE_KEY)


def chunks(items: Sequence[T], size: int = BATCH_SIZE) -> Iterator[Sequence[T]]:
    for start in range(0, len(items), size):
        yield items[start : start + size]


def upsert(
    client: Client,
    table: str,
    rows: Sequence[Mapping[str, Any]],
    conflict_key: Sequence[str],
) -> int:
    """Insert or update rows on the conflict key, in batches. Returns rows written.

    Rows must already be unique on conflict_key: Postgres rejects an
    INSERT ... ON CONFLICT payload that touches the same row twice.
    """
    written = 0
    for batch in chunks(rows):
        client.table(table).upsert(list(batch), on_conflict=",".join(conflict_key)).execute()
        written += len(batch)
    logger.info("%s: upserted %d rows", table, written)
    return written


def newest(client: Client, table: str, column: str, **equals: str) -> str | None:
    """The largest value of `column` among rows matching `equals`, or None if no rows."""
    query = client.table(table).select(column)
    for key, value in equals.items():
        query = query.eq(key, value)
    data = query.order(column, desc=True).limit(1).execute().data
    row = data[0] if data else None
    return str(row[column]) if isinstance(row, dict) and row.get(column) is not None else None
