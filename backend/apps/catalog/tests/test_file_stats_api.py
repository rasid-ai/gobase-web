"""GET /api/catalog/file-stats — the newest stats the data platform saved.

The stats are made by the data platform after each run (docs/adr/039);
the portal only reads the newest row, so `kb.file_stats` stands in here.
"""

from datetime import UTC, datetime

import pytest

from apps.catalog import filestats, kb

URL = "/api/catalog/file-stats"

PAYLOAD = {
    "categories": ["vectors", "documents"],
    "groups": [
        {
            "category": "vectors",
            "extension": "kml",
            "dataset": "roads",
            "state": "readable",
            "files": 3,
            "bytes": 1200,
        },
        {
            "category": "documents",
            "extension": "pdf",
            "dataset": "reports",
            "state": "failed",
            "files": 1,
            "bytes": 9000,
        },
    ],
    "notes": {"dwg": "Kept as a copy. The agent sees its name, not its content."},
    "helper_files": {"files": 12, "bytes": 400},
    "failures": [
        {
            "path": "reports/big.pdf",
            "category": "documents",
            "extension": "pdf",
            "dataset": "reports",
            "step": "convert",
            "reason": "RuntimeError: CUDA out of memory",
        }
    ],
    "failures_total": 1,
}


@pytest.fixture()
def saved(monkeypatch):
    row = {
        "made_at": datetime(2026, 12, 14, 9, 30, tzinfo=UTC),
        "run_id": "abc",
        "run_status": "failure",
        "payload": PAYLOAD,
    }
    monkeypatch.setattr(kb, "file_stats", lambda: row)
    return row


def test_requires_authentication(api):
    assert api.get(URL).status_code == 401


def test_returns_the_newest_stats_grouped(as_viewer, saved):
    response = as_viewer.get(URL)
    assert response.status_code == 200
    body = response.json()
    assert body["run_status"] == "failure"
    assert body["made_at"].startswith("2026-12-14T09:30")
    assert body["totals"]["files"] == {
        "readable": 3,
        "not_supported": 0,
        "failed": 1,
        "waiting": 0,
    }
    assert body["totals"]["bytes"]["failed"] == 9000
    assert [row["name"] for row in body["categories"]] == ["vectors", "documents"]
    assert body["file_types"][0] == {
        "name": "kml",
        "category": "vectors",
        "files": {"readable": 3, "not_supported": 0, "failed": 0, "waiting": 0},
        "bytes": {"readable": 1200, "not_supported": 0, "failed": 0, "waiting": 0},
    }
    assert {row["name"] for row in body["datasets"]} == {"roads", "reports"}
    assert body["failures"][0]["label"] == "The GPU ran out of memory"
    assert body["failures"][0]["reason"] == "RuntimeError: CUDA out of memory"
    assert body["failure_labels"] == [{"label": "The GPU ran out of memory", "files": 1}]
    assert body["helper_files"] == {"files": 12, "bytes": 400}
    assert body["notes"] == PAYLOAD["notes"]
    assert body["failures_total"] == 1


@pytest.mark.parametrize(
    ("reason", "step", "expected"),
    [
        ("MissingCRS: nocrs.shp: no CRS declared", "convert", "No coordinate system"),
        ("ReadTimeout: timed out", "convert", "Took too long"),
        (
            "httpx.ConnectError: [Errno 111] Connection refused",
            "convert",
            "A service could not be reached",
        ),
        (
            "ValueError: no layer could be read (lookup: no geometry)",
            "convert",
            "No layer could be read",
        ),
        (
            "no bbox in footer and no bbox column statistics; extent unknown without a scan",
            "catalog",
            "The layer is empty or has no location",
        ),
        ("something odd", "catalog", "Could not be catalogued"),
        (None, "convert", "Could not be read"),
    ],
)
def test_errors_get_plain_labels(reason, step, expected):
    assert filestats.label(reason, step) == expected


def test_no_stats_yet_is_404(as_viewer, monkeypatch):
    monkeypatch.setattr(kb, "file_stats", lambda: None)
    assert as_viewer.get(URL).status_code == 404


def test_categories_keep_a_fixed_order_whatever_their_size():
    """Vectors, rasters, images, documents...: never re-sorted by size, and
    a category with no files is left out. File types stay largest first."""
    groups = [
        {"category": c, "extension": e, "dataset": "d", "state": "readable", "files": n, "bytes": n}
        for c, e, n in (
            ("documents", "pdf", 50),
            ("images", "jpg", 900),
            ("other", "db", 5),
            ("vectors", "shp", 2),
        )
    ]
    body = filestats.shape(
        {"made_at": datetime(2026, 12, 14, tzinfo=UTC), "payload": {"groups": groups}}
    )
    assert [r["name"] for r in body["categories"]] == ["vectors", "images", "documents", "other"]
    assert [r["name"] for r in body["file_types"]] == ["jpg", "pdf", "db", "shp"]
