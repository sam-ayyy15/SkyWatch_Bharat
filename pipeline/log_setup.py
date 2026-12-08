"""Logging: console plus a rotating file (5 MB x 7 backups) for local runs.

In GitHub Actions the console output is the log of record; the file is a local aid.
"""

from __future__ import annotations

import logging
import logging.handlers
from pathlib import Path

LOG_DIR = Path(__file__).resolve().parent / "logs"
LOG_FORMAT = "%(asctime)s %(levelname)-7s %(name)s: %(message)s"


def setup_logging(level: int = logging.INFO, *, log_file: bool = True) -> None:
    root = logging.getLogger()
    root.setLevel(level)
    root.handlers.clear()  # idempotent when called twice in one process
    formatter = logging.Formatter(LOG_FORMAT)

    console = logging.StreamHandler()
    console.setFormatter(formatter)
    root.addHandler(console)

    if log_file:
        LOG_DIR.mkdir(exist_ok=True)
        rotating = logging.handlers.RotatingFileHandler(
            LOG_DIR / "pipeline.log", maxBytes=5 * 1024 * 1024, backupCount=7, encoding="utf-8"
        )
        rotating.setFormatter(formatter)
        root.addHandler(rotating)

    # supabase-py's HTTP client logs every request at INFO.
    logging.getLogger("httpx").setLevel(logging.WARNING)
