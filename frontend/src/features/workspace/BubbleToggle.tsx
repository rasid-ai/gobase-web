import { CircleDot } from 'lucide-react'
import { useCallback, useState } from 'react'

import { cn } from '@/lib/utils'

/** Where the choice is kept between visits. */
export const BUBBLES_KEY = 'map.bubbles'

function stored(): boolean {
  return window.localStorage.getItem(BUBBLES_KEY) !== 'off'
}

/**
 * Whether drawn layers show their bubbles when zoomed out (docs/adr/037):
 * on by default, kept in localStorage.
 */
export function useBubbles(): [boolean, () => void] {
  const [on, setOn] = useState(stored)
  const toggle = useCallback(() => {
    setOn((was) => {
      window.localStorage.setItem(BUBBLES_KEY, was ? 'off' : 'on')
      return !was
    })
  }, [])
  return [on, toggle]
}

/** The "Bubble view" button, centred at the bottom of the map. */
export function BubbleToggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onToggle}
      title={on ? 'Hide the bubbles shown when zoomed out' : 'Show bubbles when zoomed out'}
      className={cn(
        'absolute bottom-8 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1.5 rounded-full border px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.06em] shadow-sm backdrop-blur',
        on
          ? 'border-primary bg-primary text-primary-foreground hover:bg-primary/90'
          : 'border-border bg-background/95 text-muted-foreground hover:text-foreground',
      )}
    >
      <CircleDot className="size-3.5" aria-hidden />
      Bubble view {on ? 'on' : 'off'}
    </button>
  )
}
