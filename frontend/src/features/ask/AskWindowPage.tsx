import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import type { AskContextRequest } from '@/api/generated/model'

import { type AskScope, AskPanel } from './AskPanel'
import { type AskMessage, openChannel } from './askChannel'
import { useAsk } from './useAsk'

type MapState = {
  context: AskContextRequest
  scope: AskScope
  assetSelected: boolean
  featureClicked: boolean
}

/**
 * `/ask?session=<id>`: the Ask conversation in a window of its own
 * (docs/adr/035), for a second screen next to the Atlas page.
 *
 * The window holds the conversation; the map stays in the Atlas tab. They
 * talk over a BroadcastChannel (askChannel.ts): the map sends what the next
 * question is about, the window sends back what an answer puts on the map
 * and clicks on its citations. With no map open, a question is about the
 * whole catalog, and the context line says so.
 *
 * Closing the window docks the conversation back in the Atlas tab.
 */
export function AskWindowPage() {
  const [params] = useSearchParams()
  const channel = useRef<BroadcastChannel | null>(null)
  const [map, setMap] = useState<MapState | null>(null)
  const mapRef = useRef<MapState | null>(null)
  useEffect(() => {
    mapRef.current = map
  }, [map])

  const post = (message: AskMessage) => channel.current?.postMessage(message)
  const docked = useRef(false)
  const dock = useRef<() => void>(() => {})

  const ask = useAsk({
    open: true,
    getContext: () => mapRef.current?.context ?? {},
    onReference: (reference) => post({ type: 'reference', reference }),
    onDone: (references) => post({ type: 'done', references }),
  })
  // The agent stores a session at its first question; before that there is
  // nothing for the map to read back.
  const stored = ask.conversation.turns.length > 0 ? ask.conversation.sessionId : null
  const sessionId = useRef(stored)
  useEffect(() => {
    sessionId.current = stored
  }, [stored])

  // The map can ask a question here: "Tell me more" on a clicked feature.
  const sendRef = useRef(ask.send)
  useEffect(() => {
    sendRef.current = ask.send
  })

  // The session the map was showing, read back from the agent.
  const wanted = params.get('session')
  const { openSession } = ask
  useEffect(() => {
    if (wanted) void openSession(wanted)
  }, [wanted, openSession])

  useEffect(() => {
    document.title = 'Ask · Geo Portal'
    const opened = openChannel()
    channel.current = opened
    if (!opened) return
    opened.onmessage = (event: MessageEvent<AskMessage>) => {
      const message = event.data
      if (message.type === 'context') {
        const next = {
          context: message.context,
          scope: message.scope,
          assetSelected: message.assetSelected,
          featureClicked: message.featureClicked,
        }
        // Also at once: a question the map asks comes right behind this.
        mapRef.current = next
        setMap(next)
      } else if (message.type === 'ask') {
        sendRef.current(message.prompt)
      } else if (message.type === 'map-gone') {
        setMap(null)
      } else if (message.type === 'map-hello') {
        opened.postMessage({ type: 'window-open' } satisfies AskMessage)
      }
    }
    // Tell the map we are here; it answers with what it is looking at.
    opened.postMessage({ type: 'window-open' } satisfies AskMessage)
    const closing = () => {
      // Once: "Back to map" sends it, then closing the window would again.
      if (docked.current) return
      docked.current = true
      opened.postMessage({
        type: 'window-closed',
        sessionId: sessionId.current,
      } satisfies AskMessage)
    }
    dock.current = closing
    window.addEventListener('pagehide', closing)
    return () => {
      window.removeEventListener('pagehide', closing)
      opened.close()
      channel.current = null
    }
  }, [])

  return (
    <div className="flex h-screen w-full bg-background">
      <AskPanel
        mode="window"
        ask={ask}
        scope={map?.scope ?? null}
        assetSelected={map?.assetSelected ?? false}
        featureClicked={map?.featureClicked ?? false}
        onClose={() => {
          // Tell the map first: a window the browser will not close (opened by
          // hand, not by the pop-out button) still hands the chat back.
          dock.current()
          window.close()
        }}
        onSelectAsset={(assetId) => post({ type: 'select', assetId })}
        onFrame={(bbox) => post({ type: 'frame', bbox })}
      />
    </div>
  )
}
