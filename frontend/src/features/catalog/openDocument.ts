import { getCatalogDocumentPdfUrl } from '@/api/generated/catalog/catalog'
import { fetchWithSession } from '@/api/http-client'

import { isDownload, type MediaKind } from './media'

/**
 * Open a document's PDF in a new tab.
 *
 * Not a link: the PDF endpoint needs the bearer token, which a plain `href`
 * cannot carry (docs/adr/027). So the tab is opened first — synchronously,
 * inside the click, which is what popup blockers allow — and then pointed at
 * the bytes once they have been fetched with the session and wrapped in an
 * object URL. The blob keeps `application/pdf`, so the browser's own viewer
 * shows it.
 *
 * Resolves to false when the PDF could not be fetched, and closes the tab
 * again so nothing is left blank. The object URL is kept for the life of the
 * page: the tab may reload it, and nothing says when the tab is closed.
 *
 * `page` opens the viewer at that page, counted from 1 as the passages
 * endpoint reports it: every browser's viewer honours `#page=N` on the URL
 * (docs/adr/027, docs/adr/020).
 *
 * The same endpoint serves a video, a voice note or a picture under its own
 * media type (docs/adr/034), and the tab plays or shows it. For a recording
 * `page` is a second counted from 1, and `#t=` starts the player there.
 *
 * `kind` (media.ts) says what the file is before it is fetched: Word,
 * PowerPoint and Excel files are downloaded instead (docs/adr/036), and
 * Markdown and text open as plain text.
 */
export async function openDocumentPdf(
  assetId: string,
  page?: number,
  kind: MediaKind = 'pdf',
): Promise<boolean> {
  if (isDownload(kind)) return downloadDocument(assetId)
  const tab = window.open('', '_blank')
  if (!tab) return false

  try {
    const response = await fetchWithSession(getCatalogDocumentPdfUrl(assetId), { method: 'GET' })
    if (response.status !== 200) throw new Error(`HTTP ${response.status}`)
    let blob = await response.blob()
    // Markdown and plain text are shown as plain text, in UTF-8: a browser
    // would otherwise download text/markdown, or guess the encoding wrong.
    if (kind === 'text' || /^text\//.test(blob.type)) {
      blob = new Blob([await blob.text()], { type: 'text/plain;charset=utf-8' })
    }
    const recording = /^(video|audio)\//.test(blob.type)
    const place = !page ? '' : recording ? `#t=${page - 1}` : `#page=${page}`
    tab.location.href = URL.createObjectURL(blob) + place
    return true
  } catch {
    tab.close()
    return false
  }
}

/**
 * Save a Word, PowerPoint or Excel file under its own name (docs/adr/036).
 * No tab: the browser cannot show the file, so a tab would stay blank. The
 * name comes from the endpoint's Content-Disposition header.
 */
async function downloadDocument(assetId: string): Promise<boolean> {
  try {
    const response = await fetchWithSession(getCatalogDocumentPdfUrl(assetId), { method: 'GET' })
    if (response.status !== 200) return false
    const url = URL.createObjectURL(await response.blob())
    const link = document.createElement('a')
    link.href = url
    link.download = fileName(response.headers.get('content-disposition')) ?? 'document'
    document.body.append(link)
    link.click()
    link.remove()
    // The download has its own copy once the click is handled.
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
    return true
  } catch {
    return false
  }
}

/** The file name in a Content-Disposition header: `filename*=UTF-8''…` first, then `filename="…"`. */
export function fileName(header: string | null): string | null {
  if (!header) return null
  const encoded = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header)
  if (encoded) {
    try {
      return decodeURIComponent(encoded[1].trim())
    } catch {
      // fall through to the plain name
    }
  }
  const plain = /filename\s*=\s*"([^"]*)"|filename\s*=\s*([^;]+)/i.exec(header)
  return plain ? (plain[1] ?? plain[2]).trim() : null
}
