"""How far a run is, for the Data Governance page (docs/adr/040).

Two sources, joined by step name: Dagster's own step status (every step),
and the file counts the data platform's silver steps write to
`kb.run_progress` every few seconds. The page only draws the answer.
"""

from datetime import timedelta

#: A run in one of these has not finished: the page asks again.
LIVE = {"QUEUED", "NOT_STARTED", "MANAGED", "STARTING", "STARTED", "CANCELING"}

_COUNTS = ("made", "moved", "unchanged", "failed")


def _numbers(row: dict | None) -> dict:
    if row is None:
        return {
            "total": None,
            "done": None,
            "left": None,
            "counts": None,
            "seconds_per_file": None,
            "seconds_left": None,
            "finish_at": None,
            "updated_at": None,
        }
    left_s = None if row["finished"] else row["left_s"]
    counts = row["counts"] or {}
    return {
        "total": row["total"],
        "done": row["done"],
        "left": max(0, row["total"] - row["done"]),
        "counts": {key: int(counts.get(key, 0)) for key in _COUNTS},
        "seconds_per_file": row["per_file"],
        "seconds_left": left_s,
        "finish_at": row["updated_at"] + timedelta(seconds=left_s) if left_s is not None else None,
        "updated_at": row["updated_at"],
    }


def shape(detail: dict, rows: list[dict]) -> dict:
    """Dagster's run detail + the run_progress rows -> the page's answer."""
    by_step = {row["step"]: row for row in rows}
    steps = []
    for step in detail.get("steps", []):
        steps.append(
            {
                "step_key": step["step_key"],
                "status": step["status"],
                "started_at": step["started_at"],
                "duration_seconds": step["duration_seconds"],
                **_numbers(by_step.pop(step["step_key"], None)),
            }
        )
    # numbers for a step Dagster has not listed yet (it lists started steps)
    for name, row in sorted(by_step.items()):
        steps.append(
            {
                "step_key": name,
                "status": None,
                "started_at": None,
                "duration_seconds": None,
                **_numbers(row),
            }
        )
    counted = [step for step in steps if step["total"] is not None]
    return {
        "run_status": detail["status"],
        "live": detail["status"] in LIVE,
        "steps": steps,
        "steps_done": sum(step["status"] == "SUCCESS" for step in steps),
        "steps_started": sum(step["status"] is not None for step in steps),
        "files": {
            "total": sum(step["total"] for step in counted),
            "done": sum(step["done"] for step in counted),
        },
    }
