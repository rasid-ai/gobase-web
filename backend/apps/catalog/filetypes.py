"""What kinds of files were uploaded: the share of each extension in bronze.

Counted from the bronze files themselves, not from the catalog, because the
catalog keeps the converted file (a vector's GeoParquet in silver), not the
uploaded one, and never sees a file GoBase skips (docs/adr/038).

Each file is also matched to the catalog: parsed, unparsed, or not
catalogued (skipped or failed), so the chart shows what GoBase made of
each type.

A shapefile is one file: its parts (.shx, .dbf, .prj, ...) fold into the .shp
beside them. Placeholders such as `.gitkeep` are not files anyone uploaded.
"""

import threading
import time
from collections import Counter

from django.conf import settings

from apps.map import lake

from . import kb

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


def _catalog_keys(sources: list[tuple[str, str]]) -> tuple[set[str], set[str]]:
    """From active catalog rows `(modality, source_uri)`: the bronze paths it read.

    Silver keeps bronze's folders under a modality prefix (gobase
    `orchestration/lib/mirror.py` `silver_key`). An unparsed file keeps its
    whole name; anything else keeps its stem with a new suffix (`.parquet`,
    `.bundle.zip`). So: `parsed` holds "folder/stem", `unparsed` "folder/name".
    """
    parsed: set[str] = set()
    unparsed: set[str] = set()
    for modality, uri in sources:
        _, found, rest = uri.partition("/silver/")
        if not found or "/" not in rest:
            continue
        rest = rest.split("/", 1)[1]  # drop the modality folder
        if modality == "unparsed":
            unparsed.add(rest)
        else:
            parsed.add(_stem(rest.removesuffix(".bundle.zip")))
    return parsed, unparsed


def _stem(path: str) -> str:
    folder, _, name = path.rpartition("/")
    name = name.rsplit(".", 1)[0] if "." in name.lstrip(".") else name
    return f"{folder}/{name}" if folder else name


def count(files: list[str], root: str = "", sources: list[tuple[str, str]] = ()) -> dict:
    """`{total, parsed, unparsed, not_cataloged, types: [...]}`, most files first.

    Each bronze file is **parsed** (the catalog holds what was made of it),
    **unparsed** (catalogued as a file GoBase keeps but does not read), or
    **not catalogued** (skipped, failed, or not processed yet).
    """
    parsed_keys, unparsed_keys = _catalog_keys(list(sources))
    prefix = root.rstrip("/") + "/" if root else ""
    stems = {f.rsplit(".", 1)[0] for f in files if extension_of(f) == "shp"}
    counts: dict[str, Counter[str]] = {}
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
        rel = uri[len(prefix) :] if prefix and uri.startswith(prefix) else uri
        if rel in unparsed_keys:
            state = "unparsed"
        elif _stem(rel) in parsed_keys:
            state = "parsed"
        else:
            state = "not_cataloged"
        counts.setdefault(ext, Counter())[state] += 1
    total = sum(sum(c.values()) for c in counts.values())
    types = []
    for ext, c in counts.items():
        n = sum(c.values())
        types.append(
            {
                "extension": ext,
                "files": n,
                "share": round(100 * n / total, 2),
                "parsed": c["parsed"],
                "unparsed": c["unparsed"],
                "not_cataloged": c["not_cataloged"],
            }
        )
    types.sort(key=lambda t: (-t["files"], t["extension"]))
    return {
        "total": total,
        "parsed": sum(t["parsed"] for t in types),
        "unparsed": sum(t["unparsed"] for t in types),
        "not_cataloged": sum(t["not_cataloged"] for t in types),
        "types": types,
    }


def bronze_file_types() -> dict:
    """The counts for bronze now, from a cache at most CACHE_SECONDS old."""
    global _cached
    with _lock:
        if _cached is not None and time.monotonic() - _cached[0] < CACHE_SECONDS:
            return _cached[1]
        root = settings.LAKE_BRONZE_URI
        answer = count(lake.list_files(root), root, kb.active_sources())
        _cached = (time.monotonic(), answer)
        return answer


def forget() -> None:
    """Drop the cache (tests)."""
    global _cached
    with _lock:
        _cached = None
