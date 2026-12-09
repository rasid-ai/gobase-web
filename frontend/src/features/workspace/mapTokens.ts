import { useEffect, useState } from 'react'

/**
 * Bridges design tokens into MapLibre.
 *
 * Tailwind projects the map tokens into utility classes via `@theme inline`
 * (src/styles/tokens.css), but MapLibre paint properties are not classes — they
 * need real colour values. So we read the custom properties off the document
 * and hand MapLibre the resolved result, which keeps the rule in CLAUDE.md
 * intact: tokens only, never a hardcoded colour.
 */
export type MapTokens = {
  result: string
  footprint: string
  selection: string
  /** The page background: the ring and casing that lift a drawn layer off the basemap. */
  halo: string
  /** The drawn-layer palette, `--map-layer-1` to `--map-layer-N`. */
  layers: string[]
}

const TOKENS = {
  result: '--map-result',
  footprint: '--map-footprint',
  selection: '--map-selection',
  halo: '--background',
} as const

/** How many `--map-layer-*` tokens tokens.css defines. */
const LAYER_PALETTE_SIZE = 8

/**
 * Normalise any CSS colour to something MapLibre's parser accepts.
 *
 * The tokens are authored in oklch, which MapLibre's style validator rejects
 * outright. Canvas understands it, so we paint a single pixel and read the
 * channels back — that converts through the browser rather than shipping a
 * colour-space implementation of our own.
 */
function resolve(value: string): string {
  if (!value) return value
  const canvas = document.createElement('canvas')
  canvas.width = 1
  canvas.height = 1
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return value

  context.fillStyle = value
  context.fillRect(0, 0, 1, 1)
  const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data
  return a === 255 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${a / 255})`
}

/**
 * A resolved token colour as `#rrggbb`.
 *
 * The draw tool's styling accepts hex and nothing else. This converts what
 * `resolve` already produced rather than reading the token a second way, so
 * the drawn outline and the rest of the map cannot disagree about a colour.
 * Opacity is dropped: the tool takes it as a separate number.
 */
export function hex(colour: string): `#${string}` {
  const channels = colour
    .match(/\d+(\.\d+)?/g)
    ?.slice(0, 3)
    .map(Number) ?? [0, 0, 0]
  return `#${channels.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`
}

function read(): MapTokens {
  const styles = getComputedStyle(document.documentElement)
  const of = (name: string) => resolve(styles.getPropertyValue(name).trim())
  return {
    result: of(TOKENS.result),
    footprint: of(TOKENS.footprint),
    selection: of(TOKENS.selection),
    halo: of(TOKENS.halo),
    layers: Array.from({ length: LAYER_PALETTE_SIZE }, (_, i) => of(`--map-layer-${i + 1}`)),
  }
}

/**
 * One palette colour per drawn layer.
 *
 * A layer's first choice comes from its asset id, so the same layer keeps
 * its colour across reloads. If an earlier layer already holds that colour,
 * it takes the next free one, so no two layers on the map share a colour
 * until there are more layers than colours.
 */
export function layerColors(assetIds: string[], palette: string[]): Map<string, string> {
  const colors = new Map<string, string>()
  if (palette.length === 0) return colors
  const taken = new Set<number>()
  for (const id of assetIds) {
    let slot = [...id].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 0) % palette.length
    for (let tries = 0; taken.has(slot) && tries < palette.length; tries++) {
      slot = (slot + 1) % palette.length
    }
    if (taken.size < palette.length) taken.add(slot)
    colors.set(id, palette[slot])
  }
  return colors
}

/** The current token colours, re-read whenever the theme changes. */
export function useMapTokens(): MapTokens {
  const [tokens, setTokens] = useState<MapTokens>(read)

  useEffect(() => {
    // The theme swaps by toggling a class on <html>; every token changes with it.
    const observer = new MutationObserver(() => setTokens(read()))
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    })

    // matchMedia is absent outside a browser (jsdom, SSR); the class observer
    // above still covers an explicit theme choice.
    const scheme = window.matchMedia?.('(prefers-color-scheme: dark)')
    const onScheme = () => setTokens(read())
    scheme?.addEventListener('change', onScheme)

    return () => {
      observer.disconnect()
      scheme?.removeEventListener('change', onScheme)
    }
  }, [])

  return tokens
}
