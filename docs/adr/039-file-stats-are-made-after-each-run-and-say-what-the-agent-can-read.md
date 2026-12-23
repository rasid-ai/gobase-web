# ADR-039: File stats are made after each run and say what the agent can read

**Status:** Accepted · 2026-12-14 · Replaces how ADR-038 counts and shows file types

## Context

Hasan, 2026-12-14, on the File types panel (ADR-038):

- It is too much: one long list of extensions, and helper files (.dbf,
  .shx, .gpkg-wal, files inside a .gdb) look like data.
- "Unparsed" and "not in the catalog" mean the same thing to a viewer:
  the agent cannot read the file. What matters is how much the agent can
  read, and why it cannot read the rest.
- It is slow. The portal listed all of bronze (the uploaded files) when
  the panel opened, and kept the answer only 5 minutes. On the laptop
  bronze holds about 45,000 files.

The portal also guessed. It matched bronze paths to catalog rows by
folder and stem, so it could not tell a failed file from one not yet
run, and it did not know which files GoBase skips on purpose.

## Decision

- **The data platform makes the stats, once per run.** After every
  Dagster run ends (finished, failed or cancelled), a `file_stats` job
  counts every bronze file and saves the result as one row in the `kb`
  table `file_stats` (newest 20 kept). It uses the pipeline's own rules,
  so it knows what each file is and what happened to it.
- **The portal reads the newest row.** `GET /api/catalog/file-stats`
  replaces `GET /api/catalog/file-types`. One small read, so the panel
  opens at once. No stats yet → 404, and the panel says they appear after
  the next run. The portal no longer lists bronze for this.
- **Four states**, in the viewer's words:
  - **Readable**: the agent can read the content.
  - **Not supported yet**: kept, not read. Each type says why.
  - **Failed**: a step hit an error. The error is kept, with a plain
    label ("The GPU ran out of memory").
  - **Waiting**: supported, but no run has finished it yet.
- **Helper files are not counted as files.** Parts of another file
  (.dbf, .tfw, files inside a .gdb, GeoPackage journals) are one line at
  the bottom.
- **9 categories**: vectors, rasters, documents, images, audio, video,
  tabular, CAD drawings, other.
- **The backend groups the numbers.** It returns totals per state and
  ready rows per category, per file type and per dataset (top folder).
  The panel only draws them and switches between them.
- **The panel** leads with one sentence ("The agent can read 62% of your
  files") and one bar split into the four states. Tabs show categories,
  file types, datasets and failed files. Bars or pies, counts or
  percentages, files or size. Plain HTML and SVG with design tokens. No
  chart library.

## Consequences

- The numbers are as of the last run, not live. A file uploaded since
  then appears after the next run. The panel says when the stats were
  made and how that run ended.
- The portal reads one more `kb` table, `file_stats`. It is written by
  the data platform, as every `kb` table is.
- Up to 5,000 failed files are listed one by one; the total is always
  given.

## Revision, 2026-12-14

- **Fixed category order.** Categories always come in this order, in
  the API and in every view: geospatial vectors, geospatial rasters,
  images, documents, audio, video, tabular data, CAD drawings, other.
  They are never sorted by size, so each keeps its place from one run
  to the next. File types are grouped under their category in the same
  order, largest first inside each group. Datasets stay largest first.
- **A `.gdb` folder is one file, not read yet.** The data platform does
  not read file geodatabases for now. A `.gdb` counts as one Not
  supported yet file under Geospatial vectors; its internal files are
  not counted.

## Revision, 2026-12-21

- **A `.gdb` folder is read.** This replaces the last point of the
  2026-12-14 revision. The data platform reads each layer of a file
  geodatabase, so a `.gdb` is Readable when at least one of its layers
  is in the catalog, and Failed when none could be read. It still counts
  as one file, and its internal files are still not counted.
