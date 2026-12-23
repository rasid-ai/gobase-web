"""The file stats, grouped for the panel (docs/adr/039).

The data platform saves one row per run: every uploaded file counted by
category, type, dataset and state. This groups that row into what the
panel draws: totals per state, then one row per category (in a fixed
order), per file type and per dataset (largest first), and the failed
files with a plain label for each error.
The page only draws these; it adds nothing up itself.
"""

import re

STATES = ("readable", "not_supported", "failed", "waiting")

#: Categories always come in this order, never sorted by size, so a
#: category keeps its place from one run to the next.
CATEGORIES = (
    "vectors",
    "rasters",
    "images",
    "documents",
    "audio",
    "video",
    "tabular",
    "cad",
    "other",
)

#: An error, in the words a viewer understands. First match wins.
_LABELS = (
    (r"out of memory|CUDA error|OutOfMemory", "The GPU ran out of memory"),
    (r"MissingCRS|no CRS|coordinate", "No coordinate system"),
    (r"[Tt]imed? ?out|Timeout", "Took too long"),
    (
        r"ConnectError|ConnectionError|Connection refused|Max retries|unreachable",
        "A service could not be reached",
    ),
    (r"no bbox|extent unknown|empty geometry", "The layer is empty or has no location"),
    (r"same silver key", "Two files with the same name"),
    (r"no layer could be read", "No layer could be read"),
    (r"could not trash", "Could not be moved to trash"),
    (r"[Pp]ermission denied|AccessDenied", "No permission to read it"),
    (
        r"not recognized as|not a supported|Unsupported|cannot open|could not open|"
        r"Invalid|corrupt|BadZipFile|EOF",
        "The file is damaged or cannot be opened",
    ),
)


def label(reason: str | None, step: str) -> str:
    """A plain label for an error. The error itself is kept beside it."""
    for pattern, text in _LABELS:
        if reason and re.search(pattern, reason):
            return text
    return "Could not be catalogued" if step == "catalog" else "Could not be read"


def _counts() -> dict[str, int]:
    return {state: 0 for state in STATES}


def _row(name: str, category: str | None) -> dict:
    return {"name": name, "category": category, "files": _counts(), "bytes": _counts()}


def _sorted(rows: dict) -> list[dict]:
    return sorted(rows.values(), key=lambda r: (-sum(r["files"].values()), r["name"]))


def _in_order(rows: dict) -> list[dict]:
    """Categories in the fixed order; one the order does not know goes last."""
    rank = {name: i for i, name in enumerate(CATEGORIES)}
    return sorted(rows.values(), key=lambda r: (rank.get(r["name"], len(rank)), r["name"]))


def shape(saved: dict) -> dict:
    """The newest `file_stats` row -> the panel's answer."""
    payload = saved["payload"]
    totals = _row("all", None)
    categories: dict = {}
    types: dict = {}
    datasets: dict = {}
    for group in payload.get("groups", []):
        state, files, size = group["state"], group["files"], group["bytes"]
        rows = (
            totals,
            categories.setdefault(group["category"], _row(group["category"], None)),
            types.setdefault(
                (group["extension"], group["category"]),
                _row(group["extension"], group["category"]),
            ),
            datasets.setdefault(group["dataset"], _row(group["dataset"], None)),
        )
        for row in rows:
            row["files"][state] += files
            row["bytes"][state] += size

    failures = [
        {**failure, "label": label(failure.get("reason"), failure.get("step", "convert"))}
        for failure in payload.get("failures", [])
    ]
    by_label: dict[str, int] = {}
    for failure in failures:
        by_label[failure["label"]] = by_label.get(failure["label"], 0) + 1

    return {
        "made_at": saved["made_at"],
        "run_id": saved.get("run_id"),
        "run_status": saved.get("run_status"),
        "totals": {"files": totals["files"], "bytes": totals["bytes"]},
        "categories": _in_order(categories),
        "file_types": _sorted(types),
        "datasets": _sorted(datasets),
        "notes": payload.get("notes", {}),
        "helper_files": payload.get("helper_files", {"files": 0, "bytes": 0}),
        "failures": failures,
        "failure_labels": [
            {"label": text, "files": n}
            for text, n in sorted(by_label.items(), key=lambda kv: (-kv[1], kv[0]))
        ],
        "failures_total": payload.get("failures_total", len(failures)),
    }
