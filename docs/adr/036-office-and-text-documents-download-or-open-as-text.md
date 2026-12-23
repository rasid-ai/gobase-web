# ADR-036: Word, PowerPoint and Excel documents are downloaded; Markdown and text open as text

**Status:** Accepted · 2026-12-09
**Builds on:** docs/adr/034

## Context

The data platform now sends `.docx`, `.pptx`, `.xlsx`, `.md` and `.txt`
files through GoDoc (the parse and embed service) as documents, like PDFs
(gobase `offline`, GoDoc `godoc/rag/formats.py`). `doc_documents.pdf_uri`
names the original file, as for recordings (docs/adr/034). In a slide deck a
page is a slide; in a spreadsheet a page is a sheet; a text file has no
pages. Office files come back with no boxes, so they have no page images.

A browser cannot show an office file, and the offline server has no
converter (no LibreOffice in the images, by decision).

## Decision

- **The file endpoint is unchanged**: it already serves any file under the
  type its extension names.
- **Word, PowerPoint and Excel files are downloaded** under their own name
  (from `Content-Disposition`), with no blank tab. The button says
  "Download Word file", "Download slides" or "Download spreadsheet".
- **Markdown and text open in a new tab as plain UTF-8 text.**
- **Places are named by kind**: "p. 4" in a Word file, "slide 3", "sheet 2";
  a text file's passages have no place line.
- **Only a PDF gets the page preview.** The other kinds have no page image.
- The kinds are told from the extension (`frontend/src/features/catalog/media.ts`),
  as in docs/adr/034. No new field in the contract.

## Consequences

- To read an office file at the cited slide or sheet, the reader opens the
  downloaded file and goes there; the citation says where.
- The extension list is now written three times: here, gobase and GoDoc.
