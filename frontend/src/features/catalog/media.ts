/**
 * What kind of file a document is, and how its places are written.
 *
 * A document is a PDF, or a video, a voice note or a picture that the data
 * platform sends through the same parser (docs/adr/034), or a Word,
 * PowerPoint, Excel, Markdown or text file (docs/adr/036). The catalog says
 * which by the file's extension, in `format` and in the name. For a
 * recording, the numbers the API calls pages are seconds from the start,
 * counted from 1 like pages: page 1 is second 0. In slides a page is a
 * slide, in a spreadsheet a sheet.
 */
export type MediaKind = 'pdf' | 'video' | 'audio' | 'image' | 'word' | 'slides' | 'sheet' | 'text'

const KINDS: Record<string, MediaKind> = {}
for (const [kind, extensions] of [
  ['video', 'mp4 mov mkv webm avi m4v mpg mpeg wmv 3gp'],
  ['audio', 'mp3 wav m4a ogg opus oga flac aac wma amr'],
  ['image', 'jpg jpeg png webp gif bmp'],
  ['word', 'docx'],
  ['slides', 'pptx'],
  ['sheet', 'xlsx'],
  ['text', 'md txt'],
] as const) {
  for (const extension of extensions.split(' ')) KINDS[extension] = kind
}

/** From a format (`mp4`) or a file name (`arrivals.mp4`). Anything unknown is a PDF. */
export function mediaKind(formatOrName: string | null | undefined): MediaKind {
  const extension = (formatOrName ?? '').split('.').pop()?.toLowerCase() ?? ''
  return KINDS[extension] ?? 'pdf'
}

export function isRecording(kind: MediaKind): boolean {
  return kind === 'video' || kind === 'audio'
}

/**
 * Office files are downloaded, not opened: a browser shows none of them, and
 * the portal has no converter (docs/adr/036). They open in Word, PowerPoint
 * or Excel, or LibreOffice, on the reader's machine.
 */
export function isDownload(kind: MediaKind): boolean {
  return kind === 'word' || kind === 'slides' || kind === 'sheet'
}

/** The button that opens the file. */
export const OPEN_LABEL: Record<MediaKind, string> = {
  pdf: 'Open PDF',
  video: 'Play video',
  audio: 'Play recording',
  image: 'Open picture',
  word: 'Download Word file',
  slides: 'Download slides',
  sheet: 'Download spreadsheet',
  text: 'Open text',
}

/** What one "page" is called in this kind of file. */
const PAGE_WORD: Partial<Record<MediaKind, string>> = { slides: 'slide', sheet: 'sheet' }

/** Seconds as a clock: 0:07, 12:40, 1:02:05. */
export function formatClock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(whole / 3600)
  const minutes = Math.floor((whole % 3600) / 60)
  const rest = String(whole % 60).padStart(2, '0')
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`
}

/** One place in a document: "p. 3", "slide 3", "sheet 2", or the moment "0:12" in a recording. */
export function formatPlace(kind: MediaKind, page: number): string {
  if (isRecording(kind)) return formatClock(page - 1)
  const word = PAGE_WORD[kind]
  return word ? `${word} ${page}` : `p. ${page}`
}

/** A stretch of a document: "pp. 3–4", "slides 3–4", "sheets 1–2". */
export function formatPlaces(kind: MediaKind, from: number, to: number): string {
  if (from === to) return formatPlace(kind, from)
  if (isRecording(kind)) return `${formatClock(from - 1)}–${formatClock(to - 1)}`
  const word = PAGE_WORD[kind]
  return word ? `${word}s ${from}–${to}` : `pp. ${from}–${to}`
}
