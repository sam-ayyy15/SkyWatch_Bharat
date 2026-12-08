"""Small parsing helpers shared by the fetchers."""

from __future__ import annotations

from datetime import UTC, datetime


def to_utc(value: object) -> datetime | None:
    """An ISO 8601 string as an aware UTC datetime. A naive time is taken as UTC
    (GDACS and FIRMS send naive UTC). None if missing or unparseable."""
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed.astimezone(UTC) if parsed.tzinfo else parsed.replace(tzinfo=UTC)


def utc_iso(value: object) -> str | None:
    parsed = to_utc(value)
    return parsed.isoformat() if parsed else None


def float_or_none(value: object) -> float | None:
    if value is None or value == "" or isinstance(value, bool):
        return None
    try:
        return float(value)  # type: ignore[arg-type]  # str/int/float; others raise below
    except (TypeError, ValueError):
        return None
