import { type KeyboardEvent, type PointerEvent, useCallback, useEffect, useState } from 'react'

/** Where the docked panel's width is kept between visits, in pixels. */
export const WIDTH_KEY = 'ask.width'
/** 34rem: the old 24rem panel, 40 % wider. */
export const DEFAULT_WIDTH = 544
/** 24rem: narrower and a cited passage no longer fits on a line. */
export const MIN_WIDTH = 384
/** The map keeps at least 40 % of the window. */
const MAX_SHARE = 0.6
/** One arrow-key press, in pixels. */
const STEP = 32

function clamp(width: number): number {
  const max = Math.max(MIN_WIDTH, Math.floor(window.innerWidth * MAX_SHARE))
  return Math.min(max, Math.max(MIN_WIDTH, Math.round(width)))
}

function stored(): number {
  const raw = Number(window.localStorage.getItem(WIDTH_KEY))
  return clamp(Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_WIDTH)
}

/**
 * The docked Ask panel's width, and the handle on its left edge that changes it.
 *
 * Drag the handle, or focus it and press the arrow keys (left widens: the
 * panel grows into the map). The width is kept in localStorage, so it is
 * the same on the next visit, and kept within the window when that shrinks.
 */
export function usePanelWidth() {
  const [width, setWidth] = useState(stored)

  const set = useCallback((next: number) => {
    const value = clamp(next)
    setWidth(value)
    window.localStorage.setItem(WIDTH_KEY, String(value))
  }, [])

  useEffect(() => {
    const onResize = () => setWidth((current) => clamp(current))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const onPointerDown = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return
      event.preventDefault()
      const handle = event.currentTarget
      handle.setPointerCapture?.(event.pointerId)
      // The panel's right edge is the window's, so its width is the distance to it.
      const move = (moved: globalThis.PointerEvent) => set(window.innerWidth - moved.clientX)
      const up = () => {
        handle.removeEventListener('pointermove', move)
        handle.removeEventListener('pointerup', up)
        handle.removeEventListener('pointercancel', up)
      }
      handle.addEventListener('pointermove', move)
      handle.addEventListener('pointerup', up)
      handle.addEventListener('pointercancel', up)
    },
    [set],
  )

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      const change = event.key === 'ArrowLeft' ? STEP : event.key === 'ArrowRight' ? -STEP : null
      if (event.key === 'Home') set(MIN_WIDTH)
      else if (event.key === 'End') set(Number.POSITIVE_INFINITY)
      else if (change !== null) set(width + change)
      else return
      event.preventDefault()
    },
    [set, width],
  )

  return { width, max: clamp(Number.POSITIVE_INFINITY), onPointerDown, onKeyDown }
}
