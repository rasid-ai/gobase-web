"""The offline geocoder: Pelias Placeholder, run on the same machine.

Placeholder (github.com/pelias/placeholder, MIT) searches Who's On First's
administrative places worldwide -- countries, regions, districts, towns and,
where the data has them, neighbourhoods -- in one SQLite file. No streets or
addresses. It answers a name with each match's point, bounding box and
hierarchy, which is all the portal's place search returns.

Used when PLACEHOLDER_URL is set and no Esri key is (an air-gapped box). Same
shape and failure modes as esri.py, so the view treats both alike.
"""

import logging

import httpx
from django.conf import settings

logger = logging.getLogger(__name__)

#: Who's On First place types, in the words a reader expects.
KIND = {
    "country": "country",
    "dependency": "territory",
    "macroregion": "region",
    "region": "region",
    "macrocounty": "district",
    "county": "district",
    "localadmin": "municipality",
    "locality": "town",
    "borough": "borough",
    "macrohood": "neighbourhood",
    "neighbourhood": "neighbourhood",
}
#: Broader places named after a match, most specific first.
PARENTS = ("locality", "localadmin", "county", "region", "country")


class PlaceholderUnavailable(Exception):
    """Placeholder could not be reached, or did not answer with JSON."""


def find_places(text: str, limit: int | None = None) -> list[dict]:
    """Candidate places for one line of text, best first, as esri.find_places."""
    limit = limit or settings.ESRI_MAX_CANDIDATES
    try:
        response = httpx.get(
            f"{settings.PLACEHOLDER_URL.rstrip('/')}/parser/search",
            # The Arabic comma is not a separator to Placeholder; the Latin one is.
            params={"text": text.replace("\u060c", ","), "lang": "eng"},
            timeout=settings.ESRI_TIMEOUT_SECONDS,
        )
        response.raise_for_status()
        rows = response.json()
    except (httpx.TimeoutException, httpx.TransportError) as exc:
        raise PlaceholderUnavailable(type(exc).__name__) from exc
    except (httpx.HTTPStatusError, ValueError) as exc:
        raise PlaceholderUnavailable(f"bad answer: {type(exc).__name__}") from exc
    places, seen = [], set()
    for row in rows if isinstance(rows, list) else []:
        place = _place(row)
        if place is None or place["name"] in seen:
            continue
        seen.add(place["name"])
        places.append(place)
        if len(places) == limit:
            break
    return places


def _place(row: dict) -> dict | None:
    geom = row.get("geom") or {}
    try:
        lat, lon = float(geom["lat"]), float(geom["lon"])
    except (KeyError, TypeError, ValueError):
        return None
    return {"name": _name(row), "lat": lat, "lon": lon, "bbox": _bbox(geom.get("bbox"))}


def _name(row: dict) -> str:
    """'Tripoli (district), North Lebanon, Lebanon': the kind tells apart a
    town and the district named after it."""
    name = row.get("name") or ""
    kind = KIND.get(row.get("placetype", ""))
    parts = [f"{name} ({kind})" if kind and kind != "country" else name]
    lineage = (row.get("lineage") or [{}])[0]
    for level in PARENTS:
        parent = (lineage.get(level) or {}).get("name")
        if parent and parent != name and parent not in parts and level != row.get("placetype"):
            parts.append(parent)
    return ", ".join(parts)


def _bbox(text) -> list[float] | None:
    """'minlon,minlat,maxlon,maxlat' as four numbers; None if absent or inside-out."""
    try:
        box = [float(v) for v in str(text).split(",")]
    except ValueError:
        return None
    if len(box) != 4 or box[0] > box[2] or box[1] > box[3]:
        return None
    return box
