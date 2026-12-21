"""The offline geocoder (Pelias Placeholder): what the portal makes of its answer."""

from unittest.mock import patch

import httpx
import pytest

from apps.places import placeholder

TRIPOLI_DISTRICT = {
    "name": "Tripoli",
    "placetype": "county",
    "geom": {"bbox": "35.769316,34.373427,35.870987,34.458668", "lat": 34.41, "lon": 35.82},
    "lineage": [
        {
            "country": {"name": "Lebanon"},
            "region": {"name": "North Lebanon"},
            "county": {"name": "Tripoli"},
        }
    ],
}
TRIPOLI_TOWN = {
    "name": "Tripoli",
    "placetype": "locality",
    "geom": {"bbox": "35.818732,34.390577,35.870987,34.458668", "lat": 34.43, "lon": 35.84},
    "lineage": [
        {
            "country": {"name": "Lebanon"},
            "region": {"name": "North Lebanon"},
            "county": {"name": "Tripoli"},
            "locality": {"name": "Tripoli"},
        }
    ],
}


def call(body, status_code=200):
    response = httpx.Response(
        status_code, json=body, request=httpx.Request("GET", "http://geocoder/x")
    )
    with patch("apps.places.placeholder.httpx.get", return_value=response) as get:
        return placeholder.find_places("tripoli lebanon", limit=5), get


@pytest.fixture(autouse=True)
def _url(settings):
    settings.PLACEHOLDER_URL = "http://geocoder:3000/"


def test_matches_come_back_in_portal_terms_with_their_kind():
    places, get = call([TRIPOLI_DISTRICT, TRIPOLI_TOWN])
    assert places == [
        {
            "name": "Tripoli (district), North Lebanon, Lebanon",
            "lat": 34.41,
            "lon": 35.82,
            "bbox": [35.769316, 34.373427, 35.870987, 34.458668],
        },
        {
            "name": "Tripoli (town), North Lebanon, Lebanon",
            "lat": 34.43,
            "lon": 35.84,
            "bbox": [35.818732, 34.390577, 35.870987, 34.458668],
        },
    ]
    assert get.call_args.args[0] == "http://geocoder:3000/parser/search"
    assert get.call_args.kwargs["params"]["text"] == "tripoli lebanon"


def test_a_row_without_a_point_is_dropped_and_a_bad_box_is_none():
    no_point = {**TRIPOLI_TOWN, "geom": {}}
    inside_out = {**TRIPOLI_DISTRICT, "geom": {**TRIPOLI_DISTRICT["geom"], "bbox": "36,34,35,33"}}
    places, _ = call([no_point, inside_out])
    assert [p["bbox"] for p in places] == [None]


def test_duplicate_names_are_listed_once():
    places, _ = call([TRIPOLI_TOWN, TRIPOLI_TOWN])
    assert len(places) == 1


def test_unreachable_and_broken_answers_raise_unavailable():
    with patch("apps.places.placeholder.httpx.get", side_effect=httpx.ConnectError("x")):
        with pytest.raises(placeholder.PlaceholderUnavailable):
            placeholder.find_places("x")
    with pytest.raises(placeholder.PlaceholderUnavailable):
        call({"error": "boom"}, status_code=500)


def test_the_view_uses_it_when_there_is_no_esri_key(as_viewer, settings):
    settings.ESRI_API_KEY = ""
    with (
        patch("apps.places.views.placeholder.find_places", return_value=[]) as found,
        patch("apps.places.views.esri.find_places") as esri_found,
    ):
        response = as_viewer.get("/api/places/search", {"q": "Tripoli"})
    assert response.status_code == 200
    assert found.call_count == 1 and esri_found.call_count == 0


def test_the_view_is_503_with_neither_geocoder(as_viewer, settings):
    settings.ESRI_API_KEY = ""
    settings.PLACEHOLDER_URL = ""
    assert as_viewer.get("/api/places/search", {"q": "Tripoli"}).status_code == 503
