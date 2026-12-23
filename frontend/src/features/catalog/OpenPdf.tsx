import { type ReactNode, useState } from 'react'

import { type MediaKind, OPEN_LABEL } from './media'
import { openDocumentPdf } from './openDocument'

/**
 * Opens a document's file in a new tab: its PDF, or its video, voice note or
 * picture (media.ts). A button rather than a link because the
 * bytes need the session (see openDocument.ts). While they are fetched the
 * button waits; if they cannot be fetched it says so beside itself, in place,
 * and the button is there to try again.
 *
 * Used by the Assets page's cards and by the map's semantic results, so the
 * button's look is the caller's.
 */
export function OpenPdf({
  assetId,
  className,
  kind = 'pdf',
  label = OPEN_LABEL[kind],
  icon,
  page,
}: {
  assetId: string
  className: string
  /** What the document is; decides the default text. */
  kind?: MediaKind
  /** The button's text: "Open PDF" on a card, plain "Open" beside Draw in a row. */
  label?: string
  /** Decoration after the text, such as an arrow out; hidden from assistive technology by the caller. */
  icon?: ReactNode
  /** Open the viewer at this page, counted from 1. Omitted opens at the start. */
  page?: number
}) {
  const [state, setState] = useState<'idle' | 'opening' | 'failed'>('idle')

  async function open() {
    setState('opening')
    const opened = await openDocumentPdf(assetId, page, kind)
    setState(opened ? 'idle' : 'failed')
  }

  return (
    <>
      {state === 'failed' && (
        <span role="status" className="text-xs text-destructive">
          {kind === 'pdf' ? 'Could not open the PDF' : 'Could not open the file'}
        </span>
      )}
      <button type="button" onClick={open} disabled={state === 'opening'} className={className}>
        {label}
        {icon}
      </button>
    </>
  )
}
