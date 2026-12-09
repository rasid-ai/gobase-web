# ADR-037: A drawn layer shows a dot per shape when zoomed out

**Status:** Accepted · 2026-12-09

## Context

A drawn layer of polygons or lines (buildings, roads) was hard to see when the
map is zoomed out. Its style was the same at every zoom: a 25 % fill, 1.5 px
lines, no casing. A building is 10–20 m across, smaller than a pixel below
zoom 13, so MapLibre drew almost nothing. Points were fine: each is a pin.
The map must still show every feature the layer's chip counts, so clustering
or thinning was not an option.

## Decision

- **A dot per polygon and per line below zoom 13.5**, from a second GeoJSON
  source computed in the browser (`features/workspace/markers.ts`: the centre
  of a polygon's bounding box, the middle vertex of a line). The dots fade out
  between zoom 12 and 13.5 as the shapes become big enough to see. Each dot has
  a 1 px ring in the page colour (`--background`) so it stands out on any
  basemap.
- **Lines are wider when zoomed out** (2.5 px at zoom 6, 2 px at 12, 3 px at
  16) and sit on a casing in the page colour, 2 px wider, so a road stays
  visible over the basemap's roads. Polygon outlines keep 1.5 px.
- **Polygon fill is stronger when zoomed out**: 45 % at zoom 10, 25 % from 15.
- Hiding a layer hides its dots too: still only a paint change (docs/adr/008).

## Consequences

- Zoomed out, a dense layer reads as a density of dots, one per feature.
- Loading is unchanged: a layer still reads at most its page budget and says
  when it is truncated. Vector tiles would change that, and are a separate
  decision.

## Revision · 2026-12-09, same day

Hasan: still too hard to see. Everything made bolder: dots 4 px at zoom 8 to
5.5 px at 14 with a 1.5 px ring, kept until zoom 14 and gone by 15.5; lines
4 px zoomed out (3 px at 12, 4 px at 16) over a casing 3 px wider; polygon
fill 60 % at zoom 10 to 35 % at 16; polygon outlines 2.5 px at zoom 10 to
1.5 px at 16.

## Revision 2 (2026-12-09)

The light casing under lines and the light ring around dots are removed:
they read as a white outline. Instead, widths grow with the zoom
(exponential curve) so a line is thin when zoomed out and wide when
zoomed in, capped at 20 px:

- lines: 2 px at zoom 6, 4 at 12, 10 at 16, 20 at 19;
- polygon outlines: 1 px at zoom 6, 2 at 12, 4 at 16, 8 at 19;
- dots: radius 3 px at zoom 6, 4 at 10, 8 at 14, still fading out from 14 to 15.5.

The `halo` map token is gone with them.

## Revision 3 (2026-12-09)

Single dots were still too small to find. The dots now cluster
(MapLibre GeoJSON source clustering, radius 50 px, up to zoom 14):

- a cluster is one circle in the layer colour, see-through (65 %), sized by
  how many shapes it holds: 12 px for 2, 18 for 10, 26 for 50, 32 for 200,
  40 px from 1000;
- a dot that is alone stays a 6–8 px dot;
- clusters split as you zoom in, and everything fades out from zoom 14 to 15.5.

This replaces the earlier "no clustering" rule. The chip count still matches
the map: every shape is in exactly one cluster or dot. The cluster shows no
number, because the offline basemap has no font files to draw text with.

## Revision 4 (2026-12-09)

Clusters hand over to the real shapes earlier: they cluster up to zoom 10
and fade out from zoom 10 to 11.5 (was 14 to 15.5). The largest cluster is
35 px (was 40): 12 px for 2 shapes, 17 for 10, 23 for 50, 29 for 200, 35
from 1000.

## Revision 5 (2026-12-09)

A "Bubble view" button, centred at the bottom of the map, turns the
bubbles (clusters and single dots) on and off for every drawn layer. The
shapes themselves stay. On by default; the choice is kept in localStorage
(`map.bubbles`), so it holds on the next visit.
