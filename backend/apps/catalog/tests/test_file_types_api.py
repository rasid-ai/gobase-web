"""GET /api/catalog/file-types — the uploaded files in bronze, by extension.

The lake is real: a temporary directory stands in for bronze, which DuckDB
lists exactly as it lists an S3 prefix.
"""

import pytest

from apps.catalog import filetypes
from apps.map import lake

URL = "/api/catalog/file-types"


@pytest.fixture(autouse=True)
def _fresh(settings, tmp_path):
    lake.reset()
    filetypes.forget()
    settings.LAKE_BRONZE_URI = str(tmp_path)
    yield
    lake.reset()
    filetypes.forget()


def put(root, *names):
    for name in names:
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"x")


def test_requires_authentication(api):
    assert api.get(URL).status_code == 401


def test_counts_every_file_and_a_shapefile_once(as_viewer, tmp_path):
    put(
        tmp_path,
        "roads/a/a.shp",
        "roads/a/a.shx",
        "roads/a/a.dbf",
        "roads/a/a.prj",
        "roads/a/a.cpg",
        "roads/b/b.shp",
        "roads/b/b.dbf",
        "roads/b/b.shp.xml",
        "docs/report.PDF",
        "docs/notes.md",
        "docs/script.py",
        "docs/README",
        "docs/.gitkeep",
        "lonely/orphan.dbf",
    )

    response = as_viewer.get(URL)

    assert response.status_code == 200
    assert response.data["total"] == 7
    assert [(t["extension"], t["files"]) for t in response.data["types"]] == [
        ("shp", 2),
        ("(none)", 1),
        ("dbf", 1),  # no .shp beside it: a file of its own
        ("md", 1),
        ("pdf", 1),
        ("py", 1),
    ]
    assert response.data["types"][0]["share"] == 28.57


def test_an_empty_bronze_is_zero_files(as_viewer):
    response = as_viewer.get(URL)

    assert response.status_code == 200
    assert response.data == {"total": 0, "types": []}


def test_the_lake_down_is_503(as_viewer, monkeypatch):
    def down(root):
        raise lake.LakeUnavailable("no lake")

    monkeypatch.setattr(lake, "list_files", down)

    assert as_viewer.get(URL).status_code == 503
