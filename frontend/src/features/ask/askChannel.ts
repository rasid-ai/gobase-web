import type { AskContextRequest, ChatReference } from '@/api/generated/model'

import type { AskScope } from './AskPanel'

/**
 * The Atlas page and the Ask window talk over one BroadcastChannel
 * (docs/adr/035). Both are the same origin and the same signed-in user, so
 * nothing here carries a credential: the window makes its own API calls.
 *
 * Map → window: what the next question is about.
 * Window → map: what an answer puts on the map, and clicks on its citations.
 */
export type AskMessage =
  // The map, on load and on every change of what "here" is.
  | {
      type: 'context'
      context: AskContextRequest
      scope: AskScope
      assetSelected: boolean
      featureClicked: boolean
    }
  // The map asks a question in the window: "Tell me more" on a clicked feature.
  | { type: 'ask'; prompt: string }
  // The map is closing or has gone: questions are about nothing in particular.
  | { type: 'map-gone' }
  // The window opened, or the map loaded and asks whether a window is there.
  | { type: 'window-open' }
  | { type: 'map-hello' }
  // The window is closing; the map docks the conversation again.
  // null: nothing was asked there, so there is no stored session to read back.
  | { type: 'window-closed'; sessionId: string | null }
  | { type: 'reference'; reference: ChatReference }
  | { type: 'done'; references: ChatReference[] }
  | { type: 'select'; assetId: string }
  | { type: 'frame'; bbox: [number, number, number, number] }

export const CHANNEL = 'ask'
/** The window's name: opening it again focuses the one already open. */
export const WINDOW_NAME = 'geo-portal-ask'

/** The Ask window's address, for a stored session or (null) a new chat. */
export function askWindowUrl(sessionId: string | null): string {
  return sessionId ? `/ask?session=${encodeURIComponent(sessionId)}` : '/ask'
}

/** A channel, or null where the browser has none (then the pop-out is not offered). */
export function openChannel(): BroadcastChannel | null {
  return typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL)
}
