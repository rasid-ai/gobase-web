# ADR-042: A click on a drawn feature shows its attributes

**Status:** Accepted · 2026-12-23 · Changes "Navigate leaves clicks to the map" in specs/map.md

## Context

Ali, 2026-12-23: clicking a feature on the map should show its metadata.

A drawn layer showed shapes only. To learn what one shape is (a road's name,
a clinic's type) the user had to open the asset's panel, which describes the
file as a whole and not one feature.

The attributes are already in the browser: `GET /api/map/assets/{id}/data`
returns each feature with the file's columns as its properties
(docs/adr/015).

Until now a click meant one thing per mode: nothing in navigate, "what is at
this point" in point mode, a corner in draw-area mode, nothing in semantic.

## Decision

- **A click on a feature of a drawn layer opens a card with its attributes**:
  every column and value the file holds for it, in the file's order. No column
  is named in portal code.
- **In navigate, point and semantic mode.** In point mode the click also sets
  the point, as before; the card is added, nothing is taken away. In draw-area
  mode the click still belongs to the draw tool.
- **The card is anchored to the clicked spot, inside the map**, and moves
  with it. It names the layer and shows its colour.
- **It closes** from its button, on the next click that hits no feature, and
  when its layer is hidden or removed.
- **No request is made.** The values come from the data the layer already
  read. The map's own copy of a feature drops empty values and turns nested
  ones into text, so the card looks the feature up in what the API returned
  (MapLibre numbers features by their place in that data, `generateId`).
- **Bubbles are not clickable.** A bubble stands for many shapes
  (docs/adr/037).

## Consequences

- Navigate mode is no longer "clicks do nothing": a click on a drawn feature
  opens the card. A click on the basemap still does nothing.
- Where features overlap, the card shows the top one. There is no way yet to
  reach the one under it.
- A layer that is cut off by its budget (docs/adr/012) only offers the
  features it read.
- An Ask answer's layers are drawn layers, so their features can be clicked
  too.
