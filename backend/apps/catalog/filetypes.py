"""What kinds of files were uploaded: the share of each extension in bronze.

Counted from the bronze files themselves, not from the catalog, because the
catalog keeps the converted file (a vector's GeoParquet in silver), not the
uploaded one, and never sees a file GoBase skips (docs/adr/038).

A shapefile is one file: its parts (.shx, .dbf, .prj, ...) fold into the .shp
beside them. Placeholders such as `.gitkeep` are not files anyone uploaded.
"""

import threading
import time
from collections import Counter

from django.conf import settings

from apps.map import lake

# Parts of a shapefile, counted only when no .shp with the same name is beside them.
SHAPEFILE_PARTS = {"shx", "dbf", "prj", "cpg", "sbn", "sbx", "qix", "fix", "xml", "qmd"}
IGNORED = {"gitkeep", "keep", "ds_store"}
NO_EXTENSION = "(none)"
CACHE_SECONDS = 300  # listing bronze takes seconds; the chart need not be live

_lock = threading.Lock()
_cached: tuple[float, dict] | None = None


def extension_of(name: str) -> str:
    """The extension of a file name, lower case, without the dot."""
    base = name.rsplit("/", 1)[-1]
    if base.startswith(".") and base.count(".") == 1:
        return base[1:].lower()  # `.gitkeep`
    return base.rsplit(".", 1)[-1].lower() if "." in base else NO_EXTENSION


def count(files: list[str]) -> dict:
    """`{total, types: [{extension, files, share}]}`, most files first."""
    stems = {f.rsplit(".", 1)[0] for f in files if extension_of(f) == "shp"}
    counts: Counter[str] = Counter()
    for uri in files:
        if uri.endswith("/"):
            continue  # a folder marker
        ext = extension_of(uri)
        if ext in IGNORED:
            continue
        if ext in SHAPEFILE_PARTS:
            stem = uri.rsplit(".", 1)[0]
            if stem in stems or stem.endswith(".shp"):  # `x.shp.xml` too
                continue
        counts[ext] += 1
    total = sum(counts.values())
    return {
        "total": total,
        "types": [
            {"extension": ext, "files": n, "share": round(100 * n / total, 2)}
            for ext, n in sorted(counts.items(), key=lambda item: (-item[1], item[0]))
        ],
    }


def bronze_file_types() -> dict:
    """The counts for bronze now, from a cache at most CACHE_SECONDS old."""
    global _cached
    with _lock:
        if _cached is not None and time.monotonic() - _cached[0] < CACHE_SECONDS:
            return _cached[1]
        answer = count(lake.list_files(settings.LAKE_BRONZE_URI))
        _cached = (time.monotonic(), answer)
        return answer


def forget() -> None:
    """Drop the cache (tests)."""
    global _cached
    with _lock:
        _cached = None
