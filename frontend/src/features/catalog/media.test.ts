import { describe, expect, it } from 'vitest'

import type { Passage } from '@/api/generated/model'

import { formatClock, formatPlace, isDownload, mediaKind } from './media'
import { fileName } from './openDocument'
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

describe('office and text documents (docs/adr/036)', () => {
  it('are told from their extension', () => {
    expect(mediaKind('Port note.docx')).toBe('word')
    expect(mediaKind('pptx')).toBe('slides')
    expect(mediaKind('facilities.XLSX')).toBe('sheet')
    expect(mediaKind('field_notes.md')).toBe('text')
    expect(mediaKind('radio_log.txt')).toBe('text')
  })

  it('name a page as a slide or a sheet, and a text file has none', () => {
    expect(formatPlace('slides', 3)).toBe('slide 3')
    expect(formatPlace('sheet', 2)).toBe('sheet 2')
    expect(formatPlace('word', 4)).toBe('p. 4')
    expect(formatPassagePages(passage(3, 4), 'slides')).toBe('slides 3–4')
    expect(formatPassagePages(passage(2, 2), 'sheet')).toBe('sheet 2')
    expect(formatPassagePages(passage(1, 1), 'text')).toBeNull()
  })

  it('are downloaded when office files, opened when text', () => {
    expect(isDownload('word')).toBe(true)
    expect(isDownload('slides')).toBe(true)
    expect(isDownload('sheet')).toBe(true)
    expect(isDownload('text')).toBe(false)
    expect(isDownload('pdf')).toBe(false)
  })

  it('take the download name from Content-Disposition', () => {
    expect(fileName(`inline; filename*=UTF-8''%D8%AA%D9%82%D8%B1%D9%8A%D8%B1.docx`)).toBe(
      'تقرير.docx',
    )
    expect(fileName('attachment; filename="port note.docx"')).toBe('port note.docx')
    expect(fileName('inline; filename=notes.xlsx')).toBe('notes.xlsx')
    expect(fileName(null)).toBeNull()
  })
})
