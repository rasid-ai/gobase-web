# ADR-041: An Admin can stop a run that is in progress

**Status:** Accepted · 2026-12-23 · Changes "the only mutation is `launchRun`" in docs/adr/004

## Context

Ali, 2026-12-23: the Data Governance page needs a button that stops the
pipeline while it runs.

Runs now take hours. The first run after a new file type is added parses
every such file, and on a server with no graphics card that is slow. Until
now a run started by mistake, or one going wrong, could only be stopped in
Dagster's own page, which the portal's users do not open.

docs/adr/004 let the portal send Dagster one write, `launchRun`. Stopping a
run is a second write, so that rule changes here.

## Decision

- **`POST /api/runs/{run_id}/stop`, Admin only.** No body. A Viewer gets
  403, as for the launch.
- **It sends Dagster `terminateRun` with the policy `SAFE_TERMINATE`.** That
  asks the run to stop and lets it clean up. The portal never sends the other
  policy, `MARK_AS_CANCELED_IMMEDIATELY`: it only relabels the run and can
  leave its process working.
- **The answer is `202` with the run's id and status**, usually `CANCELING`.
  The run is `CANCELED` a little later, once its process has ended. The portal
  does not wait for that.
- **Only an unfinished run can be stopped.** The backend reads the run first:
  no such run is `404`; a run that is not queued, starting or running is `409`
  and Dagster is not asked. If the run ends between the read and the stop,
  Dagster refuses and the answer is `502`.
- **Any run can be stopped, not only the configured job.** The file stats job
  (docs/adr/039) shows in the same list and can be stopped the same way.
- **On the page**, a **Stop run** button shows beside **Run pipeline** for an
  Admin while a run is in progress. It names the newest unfinished run and sits
  behind a confirm dialog, as the launch does (context/ui-rules.md).
- **Each stop is logged**: who, and which run.

## Consequences

- The portal now makes two writes to Dagster. Both are Admin only, and neither
  carries a body the caller chooses.
- Files a run has already finished stay as they are. The step in progress is
  cut short; the next run does that work again.
- A document already sent to GoDoc (the parse and embed service) keeps being
  parsed there after the stop. Its result is dropped, and GoDoc deletes the job
  when its keep time ends.
- After a run is canceled, the data platform's file stats job still runs
  (docs/adr/039), so the stats describe the stopped state.
- The run list does not refresh by itself after the stop: a `CANCELING` run is
  not live (docs/adr/040). The page says to refresh.
