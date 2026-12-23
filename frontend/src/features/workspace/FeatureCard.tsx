import { MessageSquare, X } from 'lucide-react'
import { useEffect, useRef } from 'react'

import { MetadataValue } from './MetadataValue'

/**
 * Events the card keeps from the map under it: without this, dragging inside
 * the card would pan the map and scrolling a long list would zoom it.
 *
 * `click` is not in the list. React hears events only after they have passed
 * the map's element, so stopping a click here would also silence the card's
 * own Close button. The map page ignores clicks that start inside the card
 * instead: it looks for `data-feature-card` on the way up from the click.
 */
const KEPT = ['dblclick', 'mousedown', 'touchstart', 'wheel', 'contextmenu'] as const

/**
 * The attributes of one feature the user clicked on a drawn layer
 * (specs/map.md, "A clicked feature").
 *
 * It shows the feature's own columns as the file holds them, in the file's
 * order. Nothing here names a column: which attributes exist is the data's to
 * say, so the card is one key / value table whatever the layer is.
 *
 * The card sits inside the map, anchored to the clicked spot, and MapLibre
 * listens for events on the element the card lives in. See KEPT for how the
 * two are kept apart.
 *
 * "Tell me more" asks the agent about the feature: the page sends the
 * attributes with the question (docs/adr/043).
 */
export function FeatureCard({
  label,
  color,
  properties,
  onClose,
  onAsk,
  asking = false,
}: {
  /** The drawn layer the feature belongs to, as the Layers panel names it. */
  label: string
  color: string
  properties: Record<string, unknown>
  onClose: () => void
  /**
   * Ask the agent about this feature (docs/adr/043). Left out, the card has
   * no button.
   */
  onAsk?: () => void
  /** An answer is streaming, so another question cannot be sent yet. */
  asking?: boolean
}) {
  const card = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const element = card.current
    if (!element) return
    const keep = (event: Event) => event.stopPropagation()
    KEPT.forEach((name) => element.addEventListener(name, keep))
    return () => KEPT.forEach((name) => element.removeEventListener(name, keep))
  }, [])

  const count = Object.keys(properties).length

  return (
    <div
      ref={card}
      role="dialog"
      data-feature-card
      aria-label={`Feature of ${label}`}
      className="mb-2 flex max-h-80 w-80 cursor-default flex-col rounded-lg border border-border bg-background text-left text-sm text-foreground"
    >
      <header className="flex items-center gap-2 border-b border-border px-3 py-2">
        <span
          aria-hidden="true"
          className="size-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: color }}
        />
        <span className="min-w-0 flex-1 truncate font-medium" title={label}>
          {label}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close feature"
          className="rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </header>
      <div className="min-h-0 overflow-y-auto p-3">
        {count === 0 ? (
          <p className="text-muted-foreground">This feature has no attributes.</p>
        ) : (
          <MetadataValue value={properties} />
        )}
      </div>
      {onAsk ? (
        <footer className="border-t border-border p-2">
          <button
            type="button"
            onClick={onAsk}
            disabled={asking}
            className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-border px-3 py-1.5 font-mono text-[12px] uppercase tracking-[0.06em] transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
          >
            <MessageSquare aria-hidden="true" className="size-4" />
            Tell me more
          </button>
        </footer>
      ) : null}
    </div>
  )
}
