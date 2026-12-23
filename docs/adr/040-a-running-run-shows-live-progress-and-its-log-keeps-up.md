# ADR-040: A running run shows live progress, and its log keeps up

**Status:** Accepted · 2026-12-14 · Reverses "manual refresh only" in specs/runs.md for unfinished runs

## Context

Hasan, 2026-12-14, on the Data Governance page during a long run on the
GPU laptop:

- The event log "freezes". It was read once when opened. "Load more"
  showed only while Dagster said more lines existed, so lines written
  after that were never fetched.
- He cannot read one step's lines (silver_documents, silver_vector…),
  only the whole log.
- He sees each step's status, but not how many files are done, how
  many are left, and when the run should end.

The data platform already measured this: every silver step logs a
progress line every 30 seconds. It was only text in the log.

The page refreshed by hand only, because the pipeline ran weekly and
nobody watched it. Runs now take hours on the laptop, and people watch
them.

## Decision

- **The data platform writes the numbers.** Each silver step writes one
  row per (run, step) to `kb.run_progress` every 5 seconds: files to
  check, files done, made / moved / unchanged / failed, seconds per file,
  seconds left. The portal reads it and never parses log lines.
- **`GET /api/runs/{id}/progress`** joins those rows to Dagster's step
  status. It returns per step: done, left, counts, speed, a finish time;
  and for the run: files done of total, steps done. Steps that write no
  numbers (bronze, catalog) show their status only.
- **Live while unfinished.** While a run is queued, starting or running,
  the opened run (its progress and steps) and its percentage in the list
  are asked again every 5 seconds. Asking stops when the run ends.
  Finished runs keep manual refresh.
- **The log keeps up.** While the run is live, the open log reads
  forward from its last cursor every 5 seconds and adds new lines, and
  follows the newest line unless that is switched off.
- **A step filter.** Chips under the log pick one step. Dagster cannot
  filter by step, so the backend reads the log forward (up to 20 pages
  of 1,000 lines per request) until it has a page of that step's lines.

## Consequences

- One more `kb` table read, written by the data platform, as every `kb`
  table is.
- While a run is watched, one open browser asks 3 small requests every
  5 seconds. A finished run asks nothing.
- Catalog steps have no counts yet: they show running or done only.
- Steps Dagster has not started yet are not listed: Dagster reports a
  step once it starts.
