# ADR-038: The Assets page charts uploaded file types, counted from bronze

**Status:** Accepted · 2026-12-09

## Context

Hasan, 2026-12-09: show what kinds of files were uploaded, as a share per
extension (.md, .pdf, .txt, ...), including the files GoBase cannot read.
Counted in bronze (the files as uploaded), not silver (converted).

The catalog cannot answer this. A vector's `source_uri` is its GeoParquet in
silver, so the uploaded extension (.shp, .gpkg, .geojson) is lost, and a file
GoBase skips has no row at all.

## Decision

- New endpoint `GET /api/catalog/file-types` → `{total, types: [{extension,
  files, share}]}`, most files first. It lists bronze
  (`LAKE_BRONZE_URI`, default `s3://gobase/bronze`) with DuckDB's `glob`,
  through the same read-only lake access the portal already uses. Nothing is
  written. The answer is cached for 5 minutes: listing ~16,000 objects takes
  about 3 seconds.
- **A shapefile counts once.** Its parts (.shx, .dbf, .prj, .cpg, .sbn,
  .sbx, .qix, .fix, .xml, .qmd) fold into the .shp beside them; a part with
  no .shp beside it counts as its own type. Otherwise 99 % of the chart would
  be shapefile parts. Placeholders (`.gitkeep`) are not counted. A file
  with no extension is "(none)".
- On the Assets page, a **File types** button in the header opens a dialog
  with a horizontal bar chart: one bar per extension, longest first, the
  file count and the share in percent at the end of each bar (two decimals
  below 1 %, so small types still read apart).
  The 12 largest are named; the rest are one "other (N types)" bar. One
  colour (`--primary`), so no legend. The count is read only when the dialog
  opens.

## Consequences

- The portal now lists a bucket, not only reads objects. Still read-only.
- The numbers can be up to 5 minutes old.
- What "supported" means is not shown: the chart counts uploads, whatever
  became of them.
