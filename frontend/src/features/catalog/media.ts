/**
 * What kind of file a document is, and how its places are written.
 *
 * A document is a PDF, or a video, a voice note or a picture that the data
 * platform sends through the same parser (docs/adr/034). The catalog says
 * which by the file's extension, in `format` and in the name. For a
 * recording, the numbers the API calls pages are seconds from the start,
 * counted from 1 like pages: page 1 is second 0.
 */
export type MediaKind = 'pdf' | 'video' | 'audio' | 'image'

const KINDS: Record<string, MediaKind> = {}
for (const [kind, extensions] of [
  ['video', 'mp4 mov mkv webm avi m4v mpg mpeg wmv 3gp'],
  ['audio', 'mp3 wav m4a ogg opus oga flac aac wma amr'],
  ['image', 'jpg jpeg png webp gif bmp'],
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

/** The button that opens the file. */
export const OPEN_LABEL: Record<MediaKind, string> = {
  pdf: 'Open PDF',
  video: 'Play video',
  audio: 'Play recording',
  image: 'Open picture',
}

/** Seconds as a clock: 0:07, 12:40, 1:02:05. */
export function formatClock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(whole / 3600)
  const minutes = Math.floor((whole % 3600) / 60)
  const rest = String(whole % 60).padStart(2, '0')
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`
}

/** One place in a document: "p. 3", or the moment "0:12" in a recording. */
export function formatPlace(kind: MediaKind, page: number): string {
  return isRecording(kind) ? formatClock(page - 1) : `p. ${page}`
}
