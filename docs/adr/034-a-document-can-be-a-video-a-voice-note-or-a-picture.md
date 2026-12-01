# ADR-034: A document can be a video, a voice note or a picture, served by the PDF endpoint

**Status:** Accepted · 2026-12-01
**Changes:** docs/adr/027, its rule that the endpoint answers `application/pdf`

## Context

The data platform now sends videos, voice notes and pictures through the
same parser as PDFs (GoDoc, the service that parses and embeds). Each comes
back as a document: an `assets` row with `modality = 'document'`, a
`doc_documents` row, and chunks in the same Lance table (the chunk index,
context/integrations/lance.md). Three things differ from a PDF:

- `doc_documents.pdf_uri` names the original file in bronze, which is an
  `.mp4`, an `.ogg`, a `.jpg` and so on, not a PDF.
- For a video or a voice note (a recording), a chunk's `page_start` and
  `page_end` are **seconds** from the start, and `doc_documents.pages` is
  its length in seconds. Speech is a text chunk. A video also has chunks of
  type `image` with no text: a frame, found by what it shows.
- A picture file is one `image` chunk with no text, and has no pages.

The user asked to open and play these from the Assets page and from Ask.

## Decision

- **`GET /api/catalog/assets/{id}/pdf` serves whatever file the document was
  made from.** The content type is read from the file's extension, so the
  browser tab plays a recording or shows a picture. The path keeps its name:
  renaming it would break the desktop add-in and gain nothing a reader of the
  API needs.
- **Still read whole, with no Range requests** (docs/adr/027). The largest
  recording today is 18 MB. A recording of hundreds of megabytes is the day
  this needs a streaming read; nothing here prepares for it.
- **Page numbers keep their meaning in the API: counted from 1.** For a
  recording that makes page 1 second 0. The API, the Ask agent and the
  citation contract are unchanged; only the frontend writes a recording's
  page as a clock (`0:12`) and opens the player with `#t=` in place of
  `#page=`.
- **The frontend tells the kind from the extension**, in `format` on a
  catalog row and in the name on a citation
  (`frontend/src/features/catalog/media.ts`). No new field in the contract.
- **The page image endpoint answers 404 for a file that is not a PDF.**
  There is no page to draw.

## Consequences

- A document is no longer a PDF by definition. `document.pdf` in the list
  now means "its file can be opened".
- A frame or a picture shows as a row with no excerpt, only a line saying
  what it is. Opening it plays the video from that second, or shows the
  picture. The frame itself is not drawn in the page.
- The Ask agent still calls a recording's seconds "pages" when it talks.
  Its prompt lives in another repo (`gobase-agent`) and is not changed here.
- The list of extensions is written twice, here and in the data platform.
  A new one there shows as a PDF here until it is added.
