"""In-memory stand-in for the supabase-py client: only the calls the pipeline makes."""

from __future__ import annotations

from typing import Any


class FakeSupabase:
    """Stores upserts per table keyed on the conflict columns, like Postgres would."""

    def __init__(self, fail_tables: set[str] | None = None) -> None:
        self.tables: dict[str, dict[tuple[Any, ...], dict[str, Any]]] = {}
        self.requests: list[tuple[str, int]] = []  # (table, batch size)
        self.fail_tables = fail_tables or set()

    def table(self, name: str) -> _Query:
        return _Query(self, name)

    def rows(self, name: str) -> list[dict[str, Any]]:
        return list(self.tables.get(name, {}).values())


class _Query:
    def __init__(self, db: FakeSupabase, name: str) -> None:
        self.db, self.name = db, name
        self.payload: list[dict[str, Any]] = []
        self.on_conflict = ""
        self.op = "upsert"
        self.filters: list[tuple[str, Any]] = []
        self.sort: tuple[str, bool] | None = None
        self.max_rows: int | None = None

    # -- reads: select().eq().order().limit().execute().data --
    def select(self, *_columns: str, **_kw: Any) -> _Query:
        self.op = "select"
        return self

    def eq(self, column: str, value: Any) -> _Query:
        self.filters.append((column, value))
        return self

    def order(self, column: str, desc: bool = False) -> _Query:
        self.sort = (column, desc)
        return self

    def limit(self, n: int) -> _Query:
        self.max_rows = n
        return self

    def lt(self, column: str, value: str) -> _Query:
        self.before = (column, value)
        return self

    def range(self, start: int, end: int) -> _Query:
        self.window = (start, end)
        return self

    def in_(self, column: str, values: list[Any]) -> _Query:
        self.members = (column, set(values))
        return self

    def delete(self) -> _Query:
        self.op = "delete"
        return self

    def _matches(self, row: dict[str, Any]) -> bool:
        from fetchers.common import to_utc

        if not all(row.get(c) == v for c, v in self.filters):
            return False
        before = getattr(self, "before", None)
        if before and not to_utc(row.get(before[0])) < to_utc(before[1]):  # type: ignore[operator]
            return False
        members = getattr(self, "members", None)
        return not members or row.get(members[0]) in members[1]

    def _delete(self) -> Any:
        table = self.db.tables.get(self.name, {})
        for key in [k for k, row in table.items() if self._matches(row)]:
            del table[key]
        self.db.requests.append((f"delete {self.name}", 0))

    def _select(self) -> Any:
        from types import SimpleNamespace

        rows = [r for r in self.db.rows(self.name) if self._matches(r)]
        if self.sort:
            rows.sort(key=lambda r: r.get(self.sort[0]) or "", reverse=self.sort[1])  # type: ignore[index]
        window = getattr(self, "window", None)
        if window:
            rows = rows[window[0] : window[1] + 1]
        return SimpleNamespace(data=rows[: self.max_rows] if self.max_rows else rows)

    def insert(self, rows: list[dict[str, Any]]) -> _Query:
        self.payload = [{"id": n, **r} for n, r in enumerate(rows, len(self.db.rows(self.name)))]
        self.on_conflict = "id"
        return self

    def upsert(self, rows: list[dict[str, Any]], on_conflict: str = "") -> _Query:
        self.payload, self.on_conflict = rows, on_conflict
        return self

    def execute(self) -> Any:
        if self.op == "select":
            return self._select()
        if self.op == "delete":
            return self._delete()
        if self.name in self.db.fail_tables:
            raise RuntimeError(f"relation {self.name!r} does not exist")
        keys = self.on_conflict.split(",")
        seen = set()
        for row in self.payload:
            k = tuple(row[c] for c in keys)
            if k in seen:  # Postgres: ON CONFLICT DO UPDATE cannot affect a row a second time
                raise RuntimeError("ON CONFLICT DO UPDATE command cannot affect row a second time")
            seen.add(k)
        self.db.requests.append((self.name, len(self.payload)))
        table = self.db.tables.setdefault(self.name, {})
        for row in self.payload:
            table[tuple(row[c] for c in keys)] = dict(row)
        from types import SimpleNamespace

        return SimpleNamespace(data=self.payload)


class FakeResp:
    """Just enough of requests.Response for the fetchers."""

    def __init__(
        self,
        payload: Any = None,
        status: int = 200,
        *,
        text: str | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        import json as _json

        self.payload, self.status_code = payload, status
        self.text = text if text is not None else ("" if payload is None else _json.dumps(payload))
        self.content = self.text.encode()
        self.headers = headers or {}

    def raise_for_status(self) -> None:
        import requests

        if self.status_code >= 400:
            raise requests.HTTPError(
                f"{self.status_code} Error for url: {getattr(self, 'url', '')}"
            )

    def json(self) -> Any:
        return self.payload
