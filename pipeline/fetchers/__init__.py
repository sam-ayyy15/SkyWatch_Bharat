"""Source fetchers.

Contract, for every fetcher module:
1. Expose `fetch(...) -> list[Row]`, where Row keys match the target table exactly.
2. Skip and log a malformed record; let request and response-parse failures raise,
   so the pipeline marks the source failed instead of silently storing zero rows.
   A legitimately empty result returns [].
3. Log the source name, rows received and rows kept.
4. Build deterministic IDs from source fields, never random UUIDs, so reruns upsert
   the same rows instead of duplicating them.
"""
