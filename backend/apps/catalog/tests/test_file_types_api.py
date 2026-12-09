"""GET /api/catalog/file-types — the uploaded files in bronze, by extension.

The lake is real: a temporary directory stands in for bronze, which DuckDB
lists exactly as it lists an S3 prefix.
"""

import pytest

from apps.catalog import filetypes, kb
from apps.map import lake

URL = "/api/catalog/file-types"


@pytest.fixture(autouse=True)
def catalog(monkeypatch):
    """The catalog's active rows `(modality, source_uri)`; empty unless a test adds some."""
    rows: list[tuple[str, str]] = []
    monkeypatch.setattr(kb, "active_sources", lambda: rows)
    return rows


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
    assert response.data == {
        "total": 0,
        "parsed": 0,
        "unparsed": 0,
        "not_cataloged": 0,
        "types": [],
    }


def test_each_file_is_parsed_unparsed_or_not_catalogued(as_viewer, tmp_path, catalog):
    put(
        tmp_path,
        "roads/a/a.shp",
        "roads/a/a.dbf",  # parsed: silver/vector/roads/a/a.parquet
        "roads/b/b.shp",  # no catalog row: skipped or failed
        "docs/تقرير المطار 2020.pdf",  # parsed: silver/documents/.../x.bundle.zip
        "docs/old.pdf",  # not catalogued
        "docs/notes.md",  # unparsed: kept whole in silver/unparsed
        "docs/scan.tif",  # parsed as a raster
    )
    catalog.extend(
        [
            ("vector", "s3://gobase/silver/vector/roads/a/a.parquet"),
            ("document", "s3://gobase/silver/documents/docs/تقرير المطار 2020.bundle.zip"),
            ("unparsed", "s3://gobase/silver/unparsed/docs/notes.md"),
            ("raster", "s3://gobase/silver/raster/docs/scan.tif"),
        ]
    )

    data = as_viewer.get(URL).data

    by_type = {t["extension"]: t for t in data["types"]}
    assert (by_type["shp"]["parsed"], by_type["shp"]["not_cataloged"]) == (1, 1)
    assert (by_type["pdf"]["parsed"], by_type["pdf"]["not_cataloged"]) == (1, 1)
    assert by_type["md"]["unparsed"] == 1
    assert by_type["tif"]["parsed"] == 1
    assert (data["parsed"], data["unparsed"], data["not_cataloged"]) == (3, 1, 2)


def test_the_lake_down_is_503(as_viewer, monkeypatch):
    def down(root):
        raise lake.LakeUnavailable("no lake")

    monkeypatch.setattr(lake, "list_files", down)

    assert as_viewer.get(URL).status_code == 503
