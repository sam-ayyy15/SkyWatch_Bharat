"""HTTP GET with bounded retries on transient network failures."""

from __future__ import annotations

import logging
import time
from typing import Any

import requests

from config import USER_AGENT

logger = logging.getLogger(__name__)

RETRY_BACKOFF_SECONDS: tuple[int, ...] = (5, 15)
DEFAULT_TIMEOUT_S = 30  # connect and read, per attempt


def redact(text: str, secret: str | None) -> str:
    """text with secret replaced, for keys that travel in URLs (FIRMS)."""
    return text.replace(secret, "<redacted>") if secret else text


def get_with_retry(
    source: str, url: str, *, secret: str | None = None, **kwargs: Any
) -> requests.Response:
    """requests.get, retried on timeouts and connection errors only.

    Up to len(RETRY_BACKOFF_SECONDS) retries. HTTP 4xx/5xx responses are returned,
    not retried: the caller decides via resp.raise_for_status(). One transient blip
    against an upstream host must not fail the whole run. `secret` is removed from
    anything logged here; a caller with a key in the URL must also redact what it raises.
    """
    kwargs.setdefault("timeout", DEFAULT_TIMEOUT_S)
    headers = {"User-Agent": USER_AGENT, **kwargs.pop("headers", {})}
    attempts = len(RETRY_BACKOFF_SECONDS) + 1
    for attempt in range(1, attempts + 1):
        try:
            return requests.get(url, headers=headers, **kwargs)
        except (requests.exceptions.Timeout, requests.exceptions.ConnectionError) as exc:
            if attempt == attempts:
                raise
            delay = RETRY_BACKOFF_SECONDS[attempt - 1]
            logger.warning(
                "%s: request failed (attempt %d/%d): %s | retrying in %ds",
                source,
                attempt,
                attempts,
                redact(str(exc), secret),
                delay,
            )
            time.sleep(delay)
    raise AssertionError("unreachable")  # pragma: no cover
