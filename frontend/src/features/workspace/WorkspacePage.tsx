import { useQueryClient } from '@tanstack/react-query'
import type { Feature, FeatureCollection, Geometry } from 'geojson'
import type { ExpressionSpecification, StyleSpecification } from 'maplibre-gl'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Map, {
  Layer,
  type MapLayerMouseEvent,
  type MapRef,
  Marker,
  Source,
} from 'react-map-gl/maplibre'
import { useSearchParams } from 'react-router-dom'

import { getMapAssetDetailQueryOptions, useMapAssetDetail } from '@/api/generated/map/map'
import type { AskContextRequest, ChatReference, Place } from '@/api/generated/model'
import { useToast } from '@/components/ui/toast'
import { type AskScope, AskPanel } from '@/features/ask/AskPanel'
import { AskToggle } from '@/features/ask/AskToggle'
import { type AskMessage, WINDOW_NAME, askWindowUrl, openChannel } from '@/features/ask/askChannel'
import { layerLabel, layerScopeOf } from '@/features/ask/references'
import { useAsk } from '@/features/ask/useAsk'
import type { Bbox } from '@/features/places/bbox'
import { useAreaParam } from '@/features/places/useAreaParam'
import { cn } from '@/lib/utils'

import { AssetPane, type PanePlace } from './AssetPanel'
import { BubbleToggle, useBubbles } from './BubbleToggle'
import { DrawArea } from './DrawArea'
import { featureForAsk } from './askFeature'
import { FeatureCard } from './FeatureCard'
import { LayersPanel } from './LayersPanel'
import { PlaceSearch } from './PlaceSearch'
import { SemanticPane } from './SemanticPane'
import type { Coordinates } from './coordinates'
import { type Ring, areaFeature, serializeArea } from './drawnArea'
import {
  type ActiveLayer,
  LayersProvider,
  boundsOf,
  toFeatureCollection,
  useLayers,
} from './layers'
import { layerId } from './layerId'
import { layerColors, useMapTokens } from './mapTokens'
import { markerPoints } from './markers'
import { PIN_IMAGE, PIN_PIXEL_RATIO, pinImage } from './pin'
import { useAssetFeatures } from './useAssetFeatures'
import { viewportOf, windowFor } from './view'

// Side effect only: points MapLibre at its worker before any map is built.
import './mapWorker'

import 'maplibre-gl/dist/maplibre-gl.css'

/**
 * The Atlas workspace (specs/map.md).
 *
 * Click a point or draw an area, see the datasets it touches and then the
 * files of one, select a file to see its metadata and footprint, and draw its
 * features. A drawn area scopes those features to itself; asking a question
 * of it is still to come (specs/map.md).
 */

/**
 * The interaction modes, mutually exclusive (specs/map.md).
 *
 * Draw-area was taken out while it could only switch and then do nothing. It
 * is back because it now filters the catalog and scopes drawn layers to the
 * polygon (docs/adr/014); the question it will one day carry is still GP-7's.
 *
 * Semantic is the one mode a click does nothing in: the question is typed in
 * the pane, and the map only shows what the matches point at (docs/adr/018).
 */
const MODES = ['navigate', 'point', 'area', 'semantic'] as const
type Mode = (typeof MODES)[number]

const MODE_LABEL: Record<Mode, string> = {
  navigate: 'Navigate',
  point: 'Point',
  area: 'Draw area',
  semantic: 'Semantic',
}

/**
 * Where the basemap's raster tiles come from.
 *
 * Online this is OpenStreetMap's public tile server. An air-gapped box cannot
 * reach it, so the offline build sets `VITE_BASEMAP_TILES` to the tile server
 * the portal ships with (behind `/tiles/`, see docker-compose.offline.yml).
 */
const BASEMAP_TILES =
  import.meta.env.VITE_BASEMAP_TILES || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'

const OSM: StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: 'raster',
      tiles: [BASEMAP_TILES],
      tileSize: 256,
      attribution: '© OpenStreetMap contributors',
    },
  },
  layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
}

/**
 * Where the map opens: Lebanon, the area the portal is operated for.
 *
 * Centre is the middle of the country's bounding box (lon 35.10-36.63,
 * lat 33.05-34.69) and the zoom fits the whole of it with a little margin.
 * This is a starting view, not a limit — nothing constrains panning.
 */
const HOME_VIEW = { longitude: 35.87, latitude: 33.87, zoom: 8.5 }

/**
 * How the view is framed on a box.
 *
 * `maxZoom` is the important one. An asset's coverage can be a single point —
 * a box with no area — and `fitBounds` answers that with the map's maximum
 * zoom, which is far past the deepest tile the basemap has. The result is an
 * empty screen that looks like a broken map rather than a place. Capping it
 * lands on a neighbourhood instead.
 */
const FIT = { padding: 48, maxZoom: 16, duration: 600 } as const

type Point = { lon: number; lat: number }

/** One clicked feature of a drawn layer: where, which layer, and its attributes. */
/** What "Tell me more" on a clicked feature asks (docs/adr/043). */
const TELL_ME_MORE = 'Tell me more about this feature.'

type PickedFeature = Point & { layerId: string; properties: Record<string, unknown> }

/** The parts of a drawn layer that can be clicked. Bubbles stand for many shapes, so they cannot. */
const CLICKABLE_PARTS = ['fill', 'outline', 'line', 'point'] as const
const CLICKABLE_PART = new RegExp(`^asset-(.+)-(?:${CLICKABLE_PARTS.join('|')})$`)

/**
 * The layer store is scoped to the Atlas page, not the app.
 *
 * It wraps the page here rather than at the route so that anything rendering
 * the workspace — the router, a test — gets the store without extra wiring.
 */
export function WorkspacePage() {
  return (
    <LayersProvider>
      <MapWorkspace />
    </LayersProvider>
  )
}

function MapWorkspace() {
  // An asset can be chosen from the Assets page, which arrives as `?asset=`
  // (docs/adr/009). The parameter is the selection rather than a copy of it, so
  // the link survives a reload and can be shared.
  const [params, setParams] = useSearchParams()
  const linkedId = params.get('asset')
  // The searched area travels in the URL too, and is read the same way
  // (docs/adr/011).
  const [area, setArea] = useAreaParam()

  const [mode, setMode] = useState<Mode>('point')
  const [point, setPoint] = useState<Point | null>(null)
  const [clickedId, setClickedId] = useState<string | null>(null)
  // The feature whose attributes are shown, and whether the pointer is over one.
  const [picked, setPicked] = useState<PickedFeature | null>(null)
  const [overFeature, setOverFeature] = useState(false)
  // What each drawn layer holds right now, as the API returned it. The map
  // hands a clicked feature back with nested values turned into text and
  // nulls dropped; the card shows the file's own values, looked up here.
  const drawnData = useRef(new globalThis.Map<string, FeatureCollection>())
  const onLayerData = useCallback((layerId: string, data: FeatureCollection | null) => {
    if (data) drawnData.current.set(layerId, data)
    else drawnData.current.delete(layerId)
  }, [])
  // The semantic question, kept here so switching modes and back finds the
  // matches where they were.
  const [question, setQuestion] = useState('')
  // Set once the map reports its first load. The draw tool waits on it; see
  // DrawArea for why MapLibre's own readiness check cannot be used.
  const [mapReady, setMapReady] = useState(false)

  const selectedId = clickedId ?? linkedId
  const tokens = useMapTokens()
  const toast = useToast()
  const { layers, add, remove, setView, drawnArea, setDrawnArea } = useLayers()
  const [bubbles, toggleBubbles] = useBubbles()
  const colors = layerColors(
    layers.map((layer) => layer.id),
    tokens.layers,
  )
  const map = useRef<MapRef | null>(null)
  // Shown layers can be clicked; a hidden layer has nothing to click.
  const clickableLayerIds = useMemo(
    () =>
      layers
        .filter((layer) => layer.visible)
        .flatMap((layer) => CLICKABLE_PARTS.map((part) => `asset-${layer.id}-${part}`)),
    [layers],
  )
  const pickedLayer = picked
    ? layers.find((layer) => layer.id === picked.layerId && layer.visible)
    : undefined

  /**
   * Record what the map is looking at, so the drawn layers can be read for it.
   *
   * `moveend` rather than a controlled `viewState`: the camera stays
   * uncontrolled, and a settled move is the only moment the window can change.
   * MapLibre fires it once when movement stops, which is the debounce — and
   * `windowFor` snaps to a grid, so small moves do not even change the key.
   */
  const onMoveEnd = useCallback(() => {
    const instance = map.current
    if (!instance) return
    const bounds = instance.getBounds()
    setView(
      windowFor(
        [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()],
        instance.getZoom(),
      ),
    )
  }, [setView])

  const onLoad = useCallback(() => {
    setMapReady(true)
    onMoveEnd()
  }, [onMoveEnd])

  // The pin the point layers draw (pin.ts), in the result colour. Added once
  // the map has loaded, redrawn when the theme changes the colour, and added
  // again whenever a style reload drops it (`styleimagemissing`).
  useEffect(() => {
    const instance = map.current?.getMap?.()
    if (!mapReady || !instance) return
    const put = () => {
      const image = pinImage(tokens.result)
      if (!image) return
      if (instance.hasImage(PIN_IMAGE)) instance.updateImage(PIN_IMAGE, image)
      else instance.addImage(PIN_IMAGE, image, { pixelRatio: PIN_PIXEL_RATIO })
    }
    const missing = (event: { id: string }) => {
      if (event.id === PIN_IMAGE) put()
    }
    put()
    instance.on('styleimagemissing', missing)
    return () => {
      instance.off('styleimagemissing', missing)
    }
  }, [mapReady, tokens.result])

  // A drawn area and a clicked point are one selection, never both, so the
  // pane asks the catalog about whichever is set (docs/adr/014, docs/adr/016).
  // The point keeps its key order: the generated client builds the URL in the
  // object's own order.
  const place = useMemo((): PanePlace | null => {
    if (drawnArea) return { area: serializeArea(drawnArea) }
    if (point) return { lon: point.lon, lat: point.lat }
    return null
  }, [drawnArea, point])
  const placeKey = place ? JSON.stringify(place) : 'none'

  const areaOutline = useMemo(() => (drawnArea ? areaFeature(drawnArea) : null), [drawnArea])

  const detail = useMapAssetDetail(selectedId ?? '', {
    query: { enabled: selectedId !== null },
  })

  const selected = detail.data?.status === 200 ? detail.data.data : null

  /**
   * The selected asset's coverage.
   *
   * It is a stand-in for data you cannot see, so it gives way as soon as you
   * can see it: drawing the asset's features leaves the box outlining the very
   * thing it was describing. Hiding the layer brings the box back, because
   * then there is nothing to see again.
   */
  const footprint = useMemo((): Feature | null => {
    if (!selected?.footprint) return null
    const shown = layers.some((layer) => layer.assetId === selected.asset_id && layer.visible)
    if (shown) return null
    // The contract types a footprint as an open object; the server builds it
    // with PostGIS's ST_AsGeoJSON, so it is a GeoJSON geometry.
    return { type: 'Feature', properties: {}, geometry: selected.footprint as unknown as Geometry }
  }, [selected, layers])

  /**
   * Select an asset, or clear the selection.
   *
   * One selection with two ways in — a row in the point list, or the `?asset=`
   * link — so clearing has to take both. Leaving the parameter behind would
   * re-select the linked asset on the next render.
   */
  const select = useCallback(
    (assetId: string | null) => {
      setClickedId(assetId)
      if (params.has('asset')) {
        const next = new URLSearchParams(params)
        next.delete('asset')
        setParams(next, { replace: true })
      }
    },
    [params, setParams],
  )

  function onMapClick(event: MapLayerMouseEvent) {
    // In draw-area mode every click belongs to the draw tool.
    if (mode === 'area') return
    // The feature card sits inside the map, so a click on it arrives here too.
    if (insideFeatureCard(event.originalEvent?.target)) return
    // A click on a drawn feature shows that feature's attributes, in every
    // other mode; a click anywhere else closes them.
    setPicked(pickFeature(event, drawnData.current))
    // Only point mode goes on to inspect the place; navigate and semantic
    // leave the rest of the click to the map.
    if (mode !== 'point') return
    select(null)
    // A point and an area are one selection: choosing a point drops the area,
    // and layers go back to following the map.
    setDrawnArea(null)
    setPoint({ lon: event.lngLat.lng, lat: event.lngLat.lat })
  }

  /**
   * A polygon was finished.
   *
   * The mirror of `onMapClick`: it replaces the point, clears the selection,
   * and becomes what the panel lists and what drawn layers are read for.
   * The mode is left alone, so drawing again replaces the area.
   */
  const onDrawn = useCallback(
    (ring: Ring) => {
      select(null)
      setPoint(null)
      setDrawnArea(ring)
    },
    [select, setDrawnArea],
  )

  /**
   * Go to a typed coordinate, or to a place that was searched for.
   *
   * Deliberately the same end state as `onMapClick`: a point set, the previous
   * selection cleared, the marker moved. The only additions are moving the
   * view, since nothing else would show you where you landed, and switching
   * the mode, so the mode switch keeps telling the truth about what a
   * subsequent click will do.
   *
   * A place may bring its own extent, which is a better frame than any fixed
   * zoom: a country and a street corner are not the same trip. FIT's maxZoom is
   * what stops a tiny extent landing past the deepest tile the basemap has,
   * exactly as it does for an asset's coverage.
   */
  function goTo({ lat, lon }: Coordinates, box?: Bbox | null) {
    setMode('point')
    select(null)
    setDrawnArea(null)
    setPoint({ lon, lat })

    if (box) {
      map.current?.fitBounds(
        [
          [box[0], box[1]],
          [box[2], box[3]],
        ],
        FIT,
      )
      return
    }

    // Keep the current zoom when it is already close enough to be useful;
    // otherwise a marker dropped at world zoom is invisible.
    const current = map.current?.getZoom() ?? 0
    map.current?.flyTo({ center: [lon, lat], zoom: Math.max(current, 12), duration: 800 })
  }

  /**
   * Go to a searched place, and put it in the URL.
   *
   * The parameters describe an area, so a reload restores the framing and the
   * name — not the marker or the panel, which are the result of an action
   * rather than of the area (docs/adr/011).
   */
  function goToPlace(place: Place) {
    const box = place.bbox ? (place.bbox as Bbox) : null
    goTo({ lat: place.lat, lon: place.lon }, box)
    setArea(box ? { name: place.name, bbox: box } : null)
  }

  // Development only: lets the map be inspected from the console when
  // something does not render. Set from the ref rather than `onLoad`, which
  // fires only when the map is first created and so is missed by a hot reload.
  useEffect(() => {
    if (!import.meta.env.DEV) return
    ;(window as unknown as { __map?: unknown }).__map = map.current?.getMap?.() ?? map.current
  })

  /**
   * Frame an asset arrived at from the Assets page.
   *
   * Only for a linked asset, and only once: a row click leaves the view alone,
   * because you are already looking at the place you clicked. A link carries no
   * view at all, so without this the footprint would draw somewhere off-screen.
   */
  const framed = useRef<string | null>(null)
  useEffect(() => {
    if (clickedId) return

    // An asset and an area can both be in the URL, and there is one camera.
    // The asset wins: its coverage is the more specific answer to "where
    // should I be looking".
    const target = linkedId ? `asset:${linkedId}` : area ? `bbox:${area.bbox.join(',')}` : null
    if (!target || framed.current === target) return

    const box = linkedId ? (selected?.footprint ? boundsOf(selected.footprint) : null) : area!.bbox
    if (!box) return

    framed.current = target
    map.current?.fitBounds(
      [
        [box[0], box[1]],
        [box[2], box[3]],
      ],
      FIT,
    )
  }, [linkedId, clickedId, selected, area])

  /**
   * Draw an asset: put it in the layer list, and go to it.
   *
   * Adding the layer is the whole action. What it shows is read for the area
   * the map is looking at and read again when that area changes
   * (docs/adr/012), so there is nothing to await here and no features to hold.
   *
   * The frame comes from the asset's own coverage, which is what moves the map
   * to where the layer is — and the layer then loads for where it landed. With
   * no coverage to go on the camera stays put, and the layer loads for the
   * view already on screen.
   *
   * Takes an id and a name rather than a catalog row, because both panels draw:
   * the point list has a row to hand and the metadata pane does not.
   */
  const draw = useCallback(
    (assetId: string, name: string) => {
      add({ assetId, label: name })

      const footprint = selectedId === assetId ? (selected?.footprint ?? null) : null
      const box = footprint ? boundsOf(footprint) : null
      if (!box) return

      map.current?.fitBounds(
        [
          [box[0], box[1]],
          [box[2], box[3]],
        ],
        FIT,
      )
    },
    [add, selected, selectedId],
  )

  /**
   * Ask (specs/ask.md). The conversation lives here rather than in the panel,
   * so closing the panel neither stops an answer nor loses it.
   *
   * What a question is about travels with it as data: the viewport always,
   * and the drawn area or the clicked point and the selected asset when there
   * is one. The context line under the panel names the most specific.
   */
  const [askOpen, setAskOpen] = useState(false)
  const queryClient = useQueryClient()
  const askScope: AskScope = drawnArea ? 'area' : point ? 'point' : 'view'

  const getAskContext = (): AskContextRequest => {
    const context: AskContextRequest = {}
    const bounds = map.current?.getBounds()
    if (bounds) {
      context.viewport = viewportOf([
        bounds.getWest(),
        bounds.getSouth(),
        bounds.getEast(),
        bounds.getNorth(),
      ])
    }
    if (drawnArea) context.area = serializeArea(drawnArea)
    else if (point) context.point = [point.lon, point.lat]
    if (selectedId) context.asset_id = selectedId
    if (picked && pickedLayer) {
      context.feature = featureForAsk(pickedLayer.assetId, picked.properties)
    }
    return context
  }

  /**
   * A reference arrived while an answer streamed: a frame moves the map, and
   * a layer is drawn, as the panel's design promises ("can add layers to the
   * map"). A layer needs its asset's name for the layers panel, which the
   * reference does not carry, so it is read first — the same read the chip
   * makes, so one request serves both.
   */
  const fit = useCallback((box: Bbox) => {
    map.current?.fitBounds(
      [
        [box[0], box[1]],
        [box[2], box[3]],
      ],
      FIT,
    )
  }, [])

  const onAskReference = useCallback(
    (reference: ChatReference) => {
      if (reference.kind === 'frame' && reference.bbox?.length === 4) {
        fit(reference.bbox as Bbox)
        return
      }
      const assetId = reference.asset_id
      // A count of 0 has nothing to draw (gobase-agent ADR-014).
      if (reference.kind !== 'layer' || !assetId || reference.total === 0) return
      void queryClient
        .fetchQuery(getMapAssetDetailQueryOptions(assetId))
        .then((answer) => {
          if (answer.status === 200) {
            const scope = layerScopeOf(reference)
            add({
              id: layerId(assetId, scope),
              assetId,
              label: layerLabel(answer.data.name, reference),
              scope,
            })
          }
        })
        .catch(() => {})
    },
    [add, fit, queryClient],
  )

  // A layer drawn while the answer streamed, that the answer did not cite in
  // the end (a mistaken first count, gobase-agent ADR-013), leaves the map.
  const onAskDone = useCallback(
    (references: ChatReference[]) => {
      for (const reference of references) {
        if (reference.kind === 'layer' && reference.asset_id && reference.cited === false) {
          remove(layerId(reference.asset_id, layerScopeOf(reference)))
        }
      }
    },
    [remove],
  )

  const ask = useAsk({
    open: askOpen,
    getContext: getAskContext,
    onReference: onAskReference,
    onDone: onAskDone,
  })

  /**
   * The Ask window (docs/adr/035): the conversation in its own browser
   * window, the map here. While it is open the panel stays closed; this tab
   * sends it what "here" is and acts on what its answers put on the map.
   */
  const [poppedOut, setPoppedOut] = useState(false)
  const askChannel = useRef<BroadcastChannel | null>(null)
  const postAsk = (message: AskMessage) => askChannel.current?.postMessage(message)
  const sendContext = () =>
    postAsk({
      type: 'context',
      context: getAskContext(),
      scope: askScope,
      assetSelected: selectedId !== null,
      featureClicked: Boolean(picked && pickedLayer),
    })
  const fromWindow = useRef<(message: AskMessage) => void>(() => {})
  const onWindowMessage = (message: AskMessage) => {
    if (message.type === 'window-open') {
      setPoppedOut(true)
      setAskOpen(false)
      sendContext()
    } else if (message.type === 'window-closed') {
      // The conversation comes back to the docked panel, read from the agent.
      setPoppedOut(false)
      ask.newChat()
      if (message.sessionId) void ask.openSession(message.sessionId)
      setAskOpen(true)
    } else if (message.type === 'reference') onAskReference(message.reference)
    else if (message.type === 'done') onAskDone(message.references)
    else if (message.type === 'select') select(message.assetId)
    else if (message.type === 'frame') fit(message.bbox)
  }
  useEffect(() => {
    fromWindow.current = onWindowMessage
  })

  useEffect(() => {
    const channel = openChannel()
    askChannel.current = channel
    if (!channel) return
    channel.onmessage = (event: MessageEvent<AskMessage>) => fromWindow.current(event.data)
    // A window may be open from before this tab loaded.
    channel.postMessage({ type: 'map-hello' } satisfies AskMessage)
    const gone = () => channel.postMessage({ type: 'map-gone' } satisfies AskMessage)
    window.addEventListener('pagehide', gone)
    return () => {
      window.removeEventListener('pagehide', gone)
      gone()
      channel.close()
      askChannel.current = null
    }
  }, [])

  // What "here" is changed: tell the window. The viewport is sent on move end.
  useEffect(() => {
    if (poppedOut) sendContext()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sendContext reads these
  }, [poppedOut, drawnArea, point, selectedId, picked, pickedLayer?.id])

  /**
   * "Tell me more" on a clicked feature (docs/adr/043): open Ask and ask
   * about it. The feature's attributes travel in the question's context, as
   * they do for any question asked while its card is open.
   */
  function askAboutFeature() {
    if (poppedOut) {
      sendContext()
      postAsk({ type: 'ask', prompt: TELL_ME_MORE })
      window.open('', WINDOW_NAME)?.focus()
      return
    }
    setAskOpen(true)
    ask.markRead()
    ask.send(TELL_ME_MORE)
  }

  function popOut() {
    const opened = window.open(
      askWindowUrl(ask.conversation.turns.length > 0 ? ask.conversation.sessionId : null),
      WINDOW_NAME,
      'popup,width=640,height=900',
    )
    // A blocked pop-up leaves the panel where it is.
    if (!opened) return
    setAskOpen(false)
    setPoppedOut(true)
  }

  return (
    <div className="flex h-full w-full">
      <div className="relative h-full min-w-0 flex-1">
        <Map
          ref={map}
          initialViewState={HOME_VIEW}
          mapStyle={OSM}
          onClick={onMapClick}
          interactiveLayerIds={clickableLayerIds}
          onMouseEnter={() => setOverFeature(true)}
          onMouseLeave={() => setOverFeature(false)}
          onLoad={onLoad}
          onMoveEnd={() => {
            onMoveEnd()
            if (poppedOut) sendContext()
          }}
          cursor={
            mode !== 'area' && overFeature
              ? 'pointer'
              : mode === 'navigate' || mode === 'semantic'
                ? 'grab'
                : 'crosshair'
          }
          style={{ position: 'absolute', inset: 0 }}
        >
          {point ? (
            <Marker longitude={point.lon} latitude={point.lat} color={tokens.selection} />
          ) : null}

          {layers.map((layer) => (
            <DrawnLayer
              key={layer.id}
              layer={layer}
              color={colors.get(layer.id) ?? tokens.result}
              bubbles={bubbles}
              onData={onLayerData}
            />
          ))}

          {/*
          The clicked feature's attributes, anchored to where it was clicked.
          Only while its layer is still drawn and shown.
        */}
          {picked && pickedLayer ? (
            <Marker longitude={picked.lon} latitude={picked.lat} anchor="bottom">
              <FeatureCard
                label={pickedLayer.label}
                color={colors.get(pickedLayer.id) ?? tokens.result}
                properties={picked.properties}
                onClose={() => setPicked(null)}
                onAsk={askAboutFeature}
                asking={ask.streaming}
              />
            </Marker>
          ) : null}

          {/*
          After the layers, so the outline sits on top of what it scopes. The
          fill is faint on purpose: it marks the area without hiding the data.
        */}
          {areaOutline ? (
            <Source id="drawn-area" type="geojson" data={areaOutline}>
              <Layer
                id="drawn-area-fill"
                type="fill"
                paint={{ 'fill-color': tokens.selection, 'fill-opacity': 0.08 }}
              />
              <Layer
                id="drawn-area-line"
                type="line"
                paint={{ 'line-color': tokens.selection, 'line-width': 2 }}
              />
            </Source>
          ) : null}

          {footprint ? (
            <Source id="footprint" type="geojson" data={footprint}>
              <Layer
                id="footprint-fill"
                type="fill"
                paint={{ 'fill-color': tokens.footprint, 'fill-opacity': 0.25 }}
              />
              <Layer
                id="footprint-line"
                type="line"
                paint={{ 'line-color': tokens.footprint, 'line-width': 1.5 }}
              />
            </Source>
          ) : null}
        </Map>

        <DrawArea
          mapRef={map}
          ready={mapReady}
          active={mode === 'area'}
          color={tokens.selection}
          onDrawn={onDrawn}
          onRefused={toast.show}
        />

        <div className="absolute left-4 top-4 z-10 flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <ModeSwitch mode={mode} onChange={setMode} />
            {drawnArea ? (
              <button
                type="button"
                onClick={() => setDrawnArea(null)}
                className="rounded-md border border-border bg-background/95 px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.06em] text-muted-foreground backdrop-blur hover:text-foreground"
              >
                Clear area
              </button>
            ) : null}
          </div>
          <PlaceSearch onGo={goTo} onGoPlace={goToPlace} />
        </div>
        <LayersPanel />
        <BubbleToggle on={bubbles} onToggle={toggleBubbles} />

        {/*
        Nothing covering the point or overlapping the area renders nothing at
        all — no panel, no error (specs/map.md). An asset reached from the
        Assets page opens the panel too, with nothing chosen and so no list
        behind it. Keyed by place, so a new point or area starts at its
        datasets with nothing typed.

        Clearing a selection keeps the list open — deselecting returns you to
        it. Drawn layers are untouched: they outlive the selection
        (docs/adr/008).

        In Semantic mode the pane is the question and its matches instead.
        The point and the area are not cleared by the switch; their pane
        comes back, keyed as before, when the mode does.

        The pane shares the right edge with the Ask toggle, so both sit in
        one column: the toggle on top while the Ask panel is closed, the pane
        below it. The column lets clicks through to the map wherever it is
        empty.
      */}
        <div className="pointer-events-none absolute inset-4 z-10 flex flex-col items-end gap-2">
          {askOpen ? null : (
            <AskToggle
              unread={ask.unread}
              detached={poppedOut}
              onOpen={() => {
                if (poppedOut) {
                  // Focus the window that is open; '' does not reload it.
                  window.open('', WINDOW_NAME)?.focus()
                  return
                }
                setAskOpen(true)
                ask.markRead()
              }}
            />
          )}
          {mode === 'semantic' ? (
            <SemanticPane
              question={question}
              onAsk={setQuestion}
              selected={selected}
              selectedId={selectedId}
              onSelect={select}
              onDraw={draw}
            />
          ) : (
            <AssetPane
              key={placeKey}
              place={place}
              label={drawnArea ? 'Assets in this area' : 'Assets at this point'}
              selected={selected}
              selectedId={selectedId}
              onSelect={select}
              onDraw={draw}
            />
          )}
        </div>
      </div>

      {askOpen ? (
        <AskPanel
          ask={ask}
          scope={askScope}
          assetSelected={selectedId !== null}
          featureClicked={Boolean(picked && pickedLayer)}
          onClose={() => setAskOpen(false)}
          onSelectAsset={select}
          onFrame={fit}
          onPopOut={typeof BroadcastChannel === 'undefined' ? undefined : popOut}
        />
      ) : null}
    </div>
  )
}

function ModeSwitch({ mode, onChange }: { mode: Mode; onChange: (mode: Mode) => void }) {
  return (
    <div
      role="radiogroup"
      aria-label="Map mode"
      className="flex overflow-hidden rounded-md border border-border bg-background/95 backdrop-blur"
    >
      {MODES.map((option) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={mode === option}
          onClick={() => onChange(option)}
          className={cn(
            'px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.06em]',
            mode === option
              ? 'bg-map-footprint/15 text-foreground'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {MODE_LABEL[option]}
        </button>
      ))}
    </div>
  )
}

/**
 * One drawn asset's features.
 *
 * Three layers because a single file may hold points, lines and polygons at
 * once — 10 of the catalog's 22 vector layers are mixed. Each filters on
 * geometry type so nothing is drawn with the wrong mark.
 */
/**
 * Which geometry types each mark draws.
 *
 * Listed in full rather than compared to one name: `geometry-type` reports the
 * feature's own type, so `MultiPolygon` is not `Polygon` and a `==` test drops
 * it silently. The catalog holds both — 12 MultiPolygon and 244
 * MultiLineString features across the Dresden layers.
 */
const AREA_TYPES = ['Polygon', 'MultiPolygon']
const LINE_TYPES = ['LineString', 'MultiLineString']
const POINT_TYPES = ['Point', 'MultiPoint']

/**
 * How a drawn layer looks, by zoom (docs/adr/037). Zoomed out, small shapes
 * vanish under a pixel, so every polygon and line also gets a dot. Dots group
 * into clusters sized by their count. They fade out between zoom 10 and 11.5 as the shapes become big enough to see.
 * Lines and outlines grow with the zoom, up to 20 px. No outline around them.
 */
const MARKERS_GONE = 11.5
const markerFade: ExpressionSpecification = [
  'interpolate',
  ['linear'],
  ['zoom'],
  10,
  1,
  MARKERS_GONE,
  0,
]
// Circle size by how many shapes a cluster holds: 12 px for 2, 35 px from 1000.
const clusterSize: ExpressionSpecification = [
  'interpolate',
  ['linear'],
  ['get', 'point_count'],
  2,
  12,
  10,
  17,
  50,
  23,
  200,
  29,
  1000,
  35,
]
// Clusters are see-through, so the shapes under them still show.
const clusterFade: ExpressionSpecification = [
  'interpolate',
  ['linear'],
  ['zoom'],
  10,
  0.65,
  MARKERS_GONE,
  0,
]
const roadWidth: ExpressionSpecification = [
  'interpolate',
  ['exponential', 1.5],
  ['zoom'],
  6,
  2,
  12,
  4,
  16,
  10,
  19,
  20,
]
const outlineWidth: ExpressionSpecification = [
  'interpolate',
  ['exponential', 1.5],
  ['zoom'],
  6,
  1,
  12,
  2,
  16,
  4,
  19,
  8,
]

/** True when a click came from inside a feature card, so the map leaves it alone. */
function insideFeatureCard(target: EventTarget | null | undefined): boolean {
  return target instanceof Element && target.closest('[data-feature-card]') !== null
}

/**
 * The drawn feature under a click, or null when the click hit none.
 *
 * The map names the layer part that was hit (`asset-<layer id>-fill`) and the
 * feature's number in that layer's data. The attributes come from that data,
 * not from the map's copy, which has lost nulls and nested values.
 */
function pickFeature(
  event: MapLayerMouseEvent,
  drawn: ReadonlyMap<string, FeatureCollection>,
): PickedFeature | null {
  const hit = event.features?.[0]
  const layerId = hit ? CLICKABLE_PART.exec(hit.layer.id)?.[1] : undefined
  if (!hit || !layerId) return null
  const original = typeof hit.id === 'number' ? drawn.get(layerId)?.features[hit.id] : undefined
  return {
    layerId,
    lon: event.lngLat.lng,
    lat: event.lngLat.lat,
    properties: (original?.properties ?? hit.properties ?? {}) as Record<string, unknown>,
  }
}

function DrawnLayer({
  layer,
  color,
  bubbles,
  onData,
}: {
  layer: ActiveLayer
  color: string
  bubbles: boolean
  /** Told what the layer holds, so a clicked feature's own values can be found. */
  onData: (layerId: string, data: FeatureCollection | null) => void
}) {
  // Only a shown layer reads. Hiding a layer is still a paint change and never
  // a fetch (docs/adr/008). Moving the map is a fetch, unless an area is drawn
  // — then the area is what is read, and moving changes nothing (docs/adr/014).
  const { features } = useAssetFeatures(layer.assetId, layer.visible, layer.scope)
  const data = useMemo(() => toFeatureCollection(features), [features])
  const markers = useMemo(() => markerPoints(data), [data])
  useEffect(() => {
    onData(layer.id, data)
    return () => onData(layer.id, null)
  }, [onData, layer.id, data])
  const visibility = layer.visible ? 'visible' : 'none'
  // The Bubble view button turns the zoomed-out bubbles off for every layer.
  const bubbleVisibility = layer.visible && bubbles ? 'visible' : 'none'

  return (
    <>
      {/* generateId numbers the features by their place in `data`, which is how
          a clicked one is found again (pickFeature). */}
      <Source id={`asset-${layer.id}`} type="geojson" data={data} generateId>
        <Layer
          id={`asset-${layer.id}-fill`}
          type="fill"
          filter={['in', ['geometry-type'], ['literal', AREA_TYPES]]}
          layout={{ visibility }}
          paint={{
            'fill-color': color,
            // Stronger when zoomed out, so a large area still reads.
            'fill-opacity': ['interpolate', ['linear'], ['zoom'], 10, 0.6, 16, 0.35],
          }}
        />
        <Layer
          id={`asset-${layer.id}-outline`}
          type="line"
          filter={['in', ['geometry-type'], ['literal', AREA_TYPES]]}
          layout={{ visibility }}
          paint={{
            'line-color': color,
            'line-width': outlineWidth,
          }}
        />
        <Layer
          id={`asset-${layer.id}-line`}
          type="line"
          filter={['in', ['geometry-type'], ['literal', LINE_TYPES]]}
          layout={{ visibility, 'line-cap': 'round', 'line-join': 'round' }}
          paint={{ 'line-color': color, 'line-width': roadWidth }}
        />
        <Layer
          id={`asset-${layer.id}-point`}
          type="symbol"
          filter={['in', ['geometry-type'], ['literal', POINT_TYPES]]}
          // A pin per point (pin.ts), its tip on the point. Every pin is drawn,
          // overlapping or not: a count on the chip must match what is shown.
          layout={{
            visibility,
            'icon-image': PIN_IMAGE,
            'icon-anchor': 'bottom',
            'icon-allow-overlap': true,
            'icon-ignore-placement': true,
            'icon-size': ['interpolate', ['linear'], ['zoom'], 8, 0.55, 14, 1],
          }}
        />
      </Source>
      {/*
      One dot per polygon and line, grouped into clusters when zoomed out
      (docs/adr/037): the more shapes in a cluster, the bigger its circle, up
      to 35 px. Clusters split as you zoom in and are gone by zoom 11.5.
      */}
      <Source
        id={`dots-${layer.id}`}
        type="geojson"
        data={markers}
        cluster
        clusterRadius={50}
        clusterMaxZoom={10}
      >
        <Layer
          id={`asset-${layer.id}-clusters`}
          type="circle"
          maxzoom={MARKERS_GONE}
          filter={['has', 'point_count']}
          layout={{ visibility: bubbleVisibility }}
          paint={{
            'circle-color': color,
            'circle-radius': clusterSize,
            'circle-opacity': clusterFade,
            'circle-stroke-color': color,
            'circle-stroke-width': 2,
            'circle-stroke-opacity': markerFade,
          }}
        />
        <Layer
          id={`asset-${layer.id}-markers`}
          type="circle"
          maxzoom={MARKERS_GONE}
          filter={['!', ['has', 'point_count']]}
          layout={{ visibility: bubbleVisibility }}
          paint={{
            'circle-color': color,
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 6, 14, 8],
            'circle-opacity': markerFade,
          }}
        />
      </Source>
    </>
  )
}
