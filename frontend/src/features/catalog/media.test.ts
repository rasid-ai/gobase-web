import { describe, expect, it } from 'vitest'

import type { Passage } from '@/api/generated/model'

import { formatClock, formatPlace, mediaKind } from './media'
import { formatPassagePages } from './PassagesBody'

const passage = (page_start: number | null, page_end: number | null) =>
  ({ page_start, page_end }) as Passage

describe('a document that is not a PDF (docs/adr/034)', () => {
  it('is told from its format or its name, and anything unknown is a PDF', () => {
    expect(mediaKind('mp4')).toBe('video')
    expect(mediaKind('Arrivals hall.MP4')).toBe('video')
    expect(mediaKind('briefing.ogg')).toBe('audio')
    expect(mediaKind('runway.jpeg')).toBe('image')
    expect(mediaKind('Case Study.pdf')).toBe('pdf')
    expect(mediaKind(null)).toBe('pdf')
  })

  it('writes seconds as a clock', () => {
    expect(formatClock(7)).toBe('0:07')
    expect(formatClock(760)).toBe('12:40')
    expect(formatClock(3725)).toBe('1:02:05')
  })

  it('reads a recording’s page as a second counted from 1', () => {
    expect(formatPlace('video', 13)).toBe('0:12')
    expect(formatPlace('pdf', 13)).toBe('p. 13')
    expect(formatPassagePages(passage(13, 41), 'audio')).toBe('0:12–0:40')
    expect(formatPassagePages(passage(1, 1), 'video')).toBe('0:00')
    expect(formatPassagePages(passage(3, 4))).toBe('pp. 3–4')
  })
})
