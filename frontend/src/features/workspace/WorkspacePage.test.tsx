/** Drawing a vector asset on the map: specs/map.md, docs/adr/008 and docs/adr/014. */

import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  getCatalogAssetListUrl,
  getCatalogDatasetListUrl,
  getCatalogSimilarAssetsUrl,
} from '@/api/generated/catalog/catalog'
import { getChatSessionListUrl, getChatTurnCreateUrl } from '@/api/generated/chat/chat'
import { getMapAssetDataUrl, getMapAssetDetailUrl } from '@/api/generated/map/map'
import type { Bbox } from '@/features/places/bbox'
import { serializeBbox } from '@/features/places/bbox'
import { type Route, fakeTab, forgetTab, mockFetch, renderApp, resetSession } from '@/test/harness'

import { PANE_LIMIT, type PanePlace } from './AssetPanel'
import { MATCHES } from './SemanticPane'
import { type Ring, serializeArea } from './drawnArea'
import { PAGE_BUDGET, PAGE_SIZE } from './useAssetFeatures'
import { windowFor } from './view'

/** A small polygon around the clicked point, as the draw tool would hand it up. */
const RING: Ring = [
  [13.7, 51.0],
  [13.8, 51.0],
  [13.8, 51.1],
  [13.7, 51.1],
  [13.7, 51.0],
]

/**
 * terra-draw needs a real map, and the map here is a stub. So the draw tool is
 * replaced with a control that finishes RING — only while draw-area mode is
 * active, as the real one only draws then.
 */
vi.mock('./DrawArea', () => ({
  DrawArea: ({ active, onDrawn }: { active: boolean; onDrawn: (ring: Ring) => void }) =>
    active ? (
      <button type="button" onClick={() => onDrawn(RING)}>
        finish drawing
      </button>
    ) : null,
}))

/**
 * MapLibre needs WebGL, which jsdom does not have.
 *
 * The map is replaced with plain elements that record what it was asked to
 * draw, so the assertions are about layers and sources rather than pixels.
 */
/** Where the stub map is looking. Tests move it to make the window change. */
const HOME: Bbox = [13.5, 50.9, 14.0, 51.2]
const camera_view = { bounds: HOME, zoom: 8.5 }

/** What the page asked the camera to do, so framing can be asserted. */
const camera = {
  fitBounds: vi.fn(),
  flyTo: vi.fn(),
  getZoom: () => camera_view.zoom,
  // The page reads the window off the map, so the stub has to have one.
  getBounds: () => ({
    getWest: () => camera_view.bounds[0],
    getSouth: () => camera_view.bounds[1],
    getEast: () => camera_view.bounds[2],
    getNorth: () => camera_view.bounds[3],
  }),
}

vi.mock('react-map-gl/maplibre', async () => {
  const { useEffect } = await import('react')
  // A named component, not an inline arrow on `default`: it uses a hook, and
  // the rules-of-hooks lint reads a lowercase name as a plain function.
  function StubMap({
    children,
    onClick,
    onLoad,
    onMoveEnd,
    interactiveLayerIds,
    ref,
  }: {
    children?: React.ReactNode
    onClick?: (event: { lngLat: { lng: number; lat: number }; features?: unknown[] }) => void
    interactiveLayerIds?: string[]
    onLoad?: () => void
    onMoveEnd?: () => void
    ref?: { current: unknown }
  }) {
    // react-map-gl hands back a ref the page steers the map through; the stub
    // records the calls instead of moving anything.
    if (ref) ref.current = camera
    // The real map reports its first view when it loads, and nothing is read
    // until it does.
    useEffect(() => {
      onLoad?.()
    }, [onLoad])
    return (
      <div data-map>
        {/* Stands in for clicking the map in point mode. */}
        <button type="button" onClick={() => onClick?.({ lngLat: { lng: 13.73, lat: 51.05 } })}>
          map surface
        </button>
        {/*
        Stands in for clicking the third feature (the polygon) of the first
        drawn layer. The real map hands back its own copy of the attributes,
        with nulls dropped and nested values as text; the stub does the same.
        */}
        <button
          type="button"
          onClick={() => {
            const fill = interactiveLayerIds?.find((id) => id.endsWith('-fill'))
            onClick?.({
              lngLat: { lng: 13.75, lat: 51.03 },
              features: fill
                ? [{ id: 2, layer: { id: fill }, properties: { name: 'map copy' } }]
                : [],
            })
          }}
        >
          drawn feature
        </button>
        {/* Stands in for a pan or zoom coming to rest. */}
        <button type="button" onClick={() => onMoveEnd?.()}>
          settle map
        </button>
        {children}
      </div>
    )
  }

  return {
    default: StubMap,
    Source: ({ id, children }: { id: string; children?: React.ReactNode }) => (
      <div data-source={id}>{children}</div>
    ),
    Layer: ({
      id,
      layout,
      filter,
    }: {
      id: string
      layout?: { visibility?: string }
      filter?: unknown
    }) => (
      <div
        data-layer={id}
        data-visibility={layout?.visibility ?? 'visible'}
        data-filter={JSON.stringify(filter ?? null)}
      />
    ),
    Marker: ({ children }: { children?: React.ReactNode }) => <div data-marker>{children}</div>,
  }
})

const ASSET_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
const OTHER_ID = 'bbbbbbbb-cccc-dddd-eeee-ffffffffffff'

const DATASET = 'road_network'
const POINT: PanePlace = { lon: 13.73, lat: 51.05 }
const AREA: PanePlace = { area: serializeArea(RING) }

/** The pane's two questions for a place: its datasets, then one dataset's files. */
function datasetsUrl(place: PanePlace, q?: string) {
  return `GET ${getCatalogDatasetListUrl({ ...place, ...(q ? { q } : {}) })}`
}

function filesUrl(place: PanePlace, extra: { q?: string; data_type?: string[] } = {}) {
  return `GET ${getCatalogAssetListUrl({
    ...place,
    dataset: DATASET,
    ...extra,
    sort: 'name',
    limit: PANE_LIMIT,
  })}`
}

const POINT_URL = datasetsUrl(POINT)

/**
 * The features request for an asset, for the window the stub map is showing.
 *
 * Built with the client's own URL builder and the real `windowFor`, because a
 * hand-written query string would be asserting the snapping arithmetic in
 * every test. That arithmetic has its own tests in `view.test.ts`.
 */
function dataUrl(id: string, cursor?: number, bounds: Bbox = HOME, zoom = 8.5) {
  return `GET ${getMapAssetDataUrl(id, {
    limit: PAGE_SIZE,
    bbox: serializeBbox(windowFor(bounds, zoom)),
    ...(cursor === undefined ? {} : { cursor }),
  })}`
}

const DATA_URL = dataUrl(ASSET_ID)
const OTHER_DATA_URL = dataUrl(OTHER_ID)

/** The features request for RING: scoped to the area, not the window. */
function areaDataUrl(id: string, cursor?: number) {
  return `GET ${getMapAssetDataUrl(id, {
    limit: PAGE_SIZE,
    area: serializeArea(RING),
    ...(cursor === undefined ? {} : { cursor }),
  })}`
}

/** Switch to draw-area mode and finish RING. */
async function drawArea(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('radio', { name: 'Draw area' }))
  await user.click(screen.getByRole('button', { name: 'finish drawing' }))
}

/** Open the one dataset the pane lists, and wait for its files. */
async function openDataset(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Open Road network' }))
  await screen.findByRole('button', { name: /^(Re)?[Dd]raw roads$/ })
}

/** Point the stub map somewhere else, then settle it. */
async function moveTo(user: ReturnType<typeof userEvent.setup>, bounds: Bbox, zoom = 8.5) {
  camera_view.bounds = bounds
  camera_view.zoom = zoom
  await user.click(screen.getByRole('button', { name: 'settle map' }))
}

function session() {
  return {
    'POST /api/auth/refresh': { status: 200, body: { access: 'access-token' } },
    'GET /api/auth/me': { status: 200, body: { username: 'viewer1', role: 'viewer' } },
  }
}

function asset(id: string, name: string) {
  return {
    asset_id: id,
    name,
    data_type: 'vector',
    format: 'geoparquet',
    dataset: DATASET,
    dataset_label: 'Road network',
    topic_path: DATASET,
    bytes: 1024,
    bbox: [13.5, 50.9, 14.0, 51.2],
    summary: null,
    time_start: null,
    time_end: null,
    ingested_at: '2026-09-24T10:00:00Z',
  }
}

function datasets() {
  return {
    results: [
      {
        dataset: DATASET,
        label: 'Road network',
        count: 2,
        data_type_counts: [{ data_type: 'vector', count: 2 }],
      },
    ],
  }
}

function files() {
  return {
    count: 2,
    results: [asset(ASSET_ID, 'roads'), asset(OTHER_ID, 'rivers')],
    data_type_counts: [{ data_type: 'vector', count: 2 }],
  }
}

/** What the pane is answered with at a place: its datasets, and the files of the one. */
function pane(place: PanePlace) {
  return {
    [datasetsUrl(place)]: { status: 200, body: datasets() },
    [filesUrl(place)]: { status: 200, body: files() },
  }
}

function feature(type: string, coordinates: unknown) {
  return { type: 'Feature', geometry: { type, coordinates }, properties: { name: 'x' } }
}

function data(overrides: Record<string, unknown> = {}) {
  return {
    asset_id: ASSET_ID,
    count: 3,
    next_cursor: null,
    features: [
      feature('Point', [13.73, 51.05]),
      feature('LineString', [
        [13.7, 51.0],
        [13.8, 51.1],
      ]),
      feature('Polygon', [
        [
          [13.7, 51.0],
          [13.8, 51.0],
          [13.8, 51.1],
          [13.7, 51.0],
        ],
      ]),
    ],
    ...overrides,
  }
}

/** Click the map, then open the dataset there, so the files appear. */
async function clickMap(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'map surface' }))
  await openDataset(user)
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  resetSession()
})

beforeEach(() => {
  camera.fitBounds.mockClear()
  // The stub camera is module state, so a test that moved it would otherwise
  // hand the next one a different window and a URL nothing mocked.
  camera_view.bounds = HOME
  camera_view.zoom = 8.5
})

describe('drawing a vector asset', () => {
  it('draws its features as fill, line and pin layers', async () => {
    mockFetch({
      ...session(),
      ...pane(POINT),
      [DATA_URL]: { status: 200, body: data() },
    })
    const user = userEvent.setup()
    renderApp('/map')

    await clickMap(user)
    await user.click(screen.getByRole('button', { name: /^Draw roads$/ }))

    await waitFor(() => {
      expect(document.querySelector(`[data-source="asset-${ASSET_ID}"]`)).toBeTruthy()
    })
    // Three marks, because one file may hold points, lines and polygons at once.
    expect(document.querySelector(`[data-layer="asset-${ASSET_ID}-fill"]`)).toBeTruthy()
    expect(document.querySelector(`[data-layer="asset-${ASSET_ID}-line"]`)).toBeTruthy()
    expect(document.querySelector(`[data-layer="asset-${ASSET_ID}-point"]`)).toBeTruthy()
  })

  it('draws Multi geometries too, not only their single-part forms', async () => {
    // `geometry-type` reports the feature's own type, so a `==` test against
    // "Polygon" silently drops every MultiPolygon. The catalog has both.
    mockFetch({
      ...session(),
      ...pane(POINT),
      [DATA_URL]: { status: 200, body: data() },
    })
    const user = userEvent.setup()
    renderApp('/map')

    await clickMap(user)
    await user.click(screen.getByRole('button', { name: /^Draw roads$/ }))

    const filterOf = async (mark: string) => {
      const node = await waitFor(() => {
        const found = document.querySelector(`[data-layer="asset-${ASSET_ID}-${mark}"]`)
        expect(found).toBeTruthy()
        return found!
      })
      return node.getAttribute('data-filter') ?? ''
    }

    expect(await filterOf('fill')).toContain('MultiPolygon')
    expect(await filterOf('line')).toContain('MultiLineString')
    // Zoomed out, every polygon and line also has a dot (docs/adr/037).
    expect(await filterOf('outline')).toContain('MultiPolygon')
    expect(document.querySelector(`[data-layer="asset-${ASSET_ID}-markers"]`)).toBeTruthy()
    expect(document.querySelector(`[data-layer="asset-${ASSET_ID}-clusters"]`)).toBeTruthy()
    expect(await filterOf('point')).toContain('MultiPoint')
  })

  it('lists the layer in the panel and marks the row as drawn', async () => {
    mockFetch({
      ...session(),
      ...pane(POINT),
      [DATA_URL]: { status: 200, body: data() },
    })
    const user = userEvent.setup()
    renderApp('/map')

    await clickMap(user)
    await user.click(screen.getByRole('button', { name: /^Draw roads$/ }))

    const panel = await screen.findByRole('region', { name: 'Active layers' })
    expect(within(panel).getByText('roads')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: /^Redraw roads$/ })).toBeInTheDocument()
  })

  it('says so when the area holds more than the budget reads', async () => {
    // Every page offers another, so the budget is what stops it rather than
    // the data running out.
    const more = data({ next_cursor: 999 })
    mockFetch({
      ...session(),
      ...pane(POINT),
      [DATA_URL]: { status: 200, body: more },
      [dataUrl(ASSET_ID, 999)]: { status: 200, body: more },
    })
    const user = userEvent.setup()
    renderApp('/map')

    await clickMap(user)
    await user.click(screen.getByRole('button', { name: /^Draw roads$/ }))

    // Three features a page until the budget stops it. Derived rather than
    // written out, so retuning the budget does not need this edited.
    const shown = PAGE_BUDGET * 3
    expect(
      await screen.findByText(new RegExp(`${shown} features shown · zoom in for the rest`)),
    ).toBeInTheDocument()
  })

  it('reads the layer again for the new area when the map settles', async () => {
    const ELSEWHERE: Bbox = [20.0, 40.0, 20.5, 40.3]
    const { calls } = mockFetch({
      ...session(),
      ...pane(POINT),
      [DATA_URL]: { status: 200, body: data() },
      [dataUrl(ASSET_ID, undefined, ELSEWHERE)]: { status: 200, body: data() },
    })
    const user = userEvent.setup()
    renderApp('/map')

    await clickMap(user)
    await user.click(screen.getByRole('button', { name: /^Draw roads$/ }))
    await waitFor(() => expect(calls).toContain(DATA_URL))

    await moveTo(user, ELSEWHERE)

    await waitFor(() => expect(calls).toContain(dataUrl(ASSET_ID, undefined, ELSEWHERE)))
  })

  it('does not read again when the map comes back to a window it already read', async () => {
    // Asset data never changes under its id — changed content gets a new
    // asset_id (kb `content_hash`) — so a window read once is good for as long
    // as it stays in the cache.
    const ELSEWHERE: Bbox = [20.0, 40.0, 20.5, 40.3]
    const { calls } = mockFetch({
      ...session(),
      ...pane(POINT),
      [DATA_URL]: { status: 200, body: data() },
      [dataUrl(ASSET_ID, undefined, ELSEWHERE)]: { status: 200, body: data() },
    })
    const user = userEvent.setup()
    renderApp('/map')

    await clickMap(user)
    await user.click(screen.getByRole('button', { name: /^Draw roads$/ }))
    await waitFor(() => expect(calls).toContain(DATA_URL))

    await moveTo(user, ELSEWHERE)
    await waitFor(() => expect(calls).toContain(dataUrl(ASSET_ID, undefined, ELSEWHERE)))
    await moveTo(user, HOME)
    // Give a background refetch every chance to show itself.
    await new Promise((resolve) => setTimeout(resolve, 50))

    expect(calls.filter((call) => call === DATA_URL)).toHaveLength(1)
  })

  it('does not read again for a move that lands in the same window', async () => {
    const { calls } = mockFetch({
      ...session(),
      ...pane(POINT),
      [DATA_URL]: { status: 200, body: data() },
    })
    const user = userEvent.setup()
    renderApp('/map')

    await clickMap(user)
    await user.click(screen.getByRole('button', { name: /^Draw roads$/ }))
    await waitFor(() => expect(calls).toContain(DATA_URL))
    const before = calls.filter((call) => call === DATA_URL).length

    // A nudge far smaller than a grid cell: the window is unchanged, so the
    // cache answers and nothing goes out.
    await moveTo(user, [13.51, 50.91, 14.01, 51.21])

    expect(calls.filter((call) => call === DATA_URL).length).toBe(before)
  })
})

describe('clicking a drawn feature', () => {
  /** The polygon, third in the file, with attributes worth telling apart. */
  function withAttributes() {
    const body = data()
    body.features[2].properties = {
      name: 'Zahle clinic',
      beds: 40,
      closed_on: null,
    } as unknown as { name: string }
    return body
  }

  async function drawRoads(
    user: ReturnType<typeof userEvent.setup>,
    extra: Record<string, Route> = {},
  ) {
    const mocked = mockFetch({
      ...session(),
      ...pane(POINT),
      [DATA_URL]: { status: 200, body: withAttributes() },
      ...extra,
    })
    renderApp('/map')
    await clickMap(user)
    await user.click(screen.getByRole('button', { name: /^Draw roads$/ }))
    await waitFor(() => {
      expect(document.querySelector(`[data-layer="asset-${ASSET_ID}-fill"]`)).toBeTruthy()
    })
    return mocked
  }

  it("shows the feature's attributes as the file holds them", async () => {
    const user = userEvent.setup()
    await drawRoads(user)

    await user.click(screen.getByRole('button', { name: 'drawn feature' }))

    const card = within(await screen.findByRole('dialog', { name: 'Feature of roads' }))
    expect(card.getByText('Zahle clinic')).toBeInTheDocument()
    expect(card.getByText('beds')).toBeInTheDocument()
    expect(card.getByText('40')).toBeInTheDocument()
    // An empty value is still listed: the file has the column.
    expect(card.getByText('closed_on')).toBeInTheDocument()
    // The file's values, not the copy the map keeps.
    expect(card.queryByText('map copy')).not.toBeInTheDocument()
  })

  it('closes from its button', async () => {
    const user = userEvent.setup()
    await drawRoads(user)
    await user.click(screen.getByRole('button', { name: 'drawn feature' }))
    await screen.findByRole('dialog', { name: 'Feature of roads' })

    await user.click(screen.getByRole('button', { name: 'Close feature' }))

    expect(screen.queryByRole('dialog', { name: 'Feature of roads' })).not.toBeInTheDocument()
  })

  it('closes when the next click lands on no feature', async () => {
    const user = userEvent.setup()
    await drawRoads(user)
    await user.click(screen.getByRole('button', { name: 'drawn feature' }))
    await screen.findByRole('dialog', { name: 'Feature of roads' })

    await user.click(screen.getByRole('button', { name: 'map surface' }))

    expect(screen.queryByRole('dialog', { name: 'Feature of roads' })).not.toBeInTheDocument()
  })

  it('goes away when its layer is hidden', async () => {
    const user = userEvent.setup()
    await drawRoads(user)
    await user.click(screen.getByRole('button', { name: 'drawn feature' }))
    await screen.findByRole('dialog', { name: 'Feature of roads' })

    await user.click(screen.getByRole('checkbox', { name: 'Show roads' }))

    expect(screen.queryByRole('dialog', { name: 'Feature of roads' })).not.toBeInTheDocument()
  })

  it('works in navigate mode, where a click does nothing else', async () => {
    const user = userEvent.setup()
    await drawRoads(user)
    await user.click(screen.getByRole('radio', { name: /navigate/i }))

    await user.click(screen.getByRole('button', { name: 'drawn feature' }))

    expect(await screen.findByRole('dialog', { name: 'Feature of roads' })).toBeInTheDocument()
  })

  describe('"Tell me more" (docs/adr/043)', () => {
    /** What `newSessionId` makes when the random bytes are all zero. */
    const SESSION = '00000000-0000-4000-8000-000000000000'
    const TURN = `POST ${getChatTurnCreateUrl(SESSION)}`
    const chat = (stream: string[]): Record<string, Route> => ({
      [`GET ${getChatSessionListUrl()}`]: { status: 200, body: { results: [] } },
      [TURN]: { status: 200, stream },
    })
    const done = `event: done\ndata: ${JSON.stringify({
      event: 'done',
      text: 'It is a clinic with 40 beds.',
      references: [],
    })}\n\n`

    beforeEach(() => {
      vi.spyOn(crypto, 'getRandomValues').mockImplementation((array) => array)
    })
    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('opens Ask and asks about the feature, sending its attributes', async () => {
      const user = userEvent.setup()
      const { fetchMock } = await drawRoads(user, chat([done]))
      await user.click(screen.getByRole('button', { name: 'drawn feature' }))
      const card = within(await screen.findByRole('dialog', { name: 'Feature of roads' }))

      await user.click(card.getByRole('button', { name: 'Tell me more' }))

      const panel = within(await screen.findByRole('complementary', { name: 'Ask' }))
      expect(await panel.findByText(/It is a clinic with 40 beds\./)).toBeInTheDocument()
      expect(panel.getAllByText('Tell me more about this feature.').length).toBeGreaterThan(0)
      expect(panel.getByText(/· 1 feature clicked$/)).toBeInTheDocument()

      const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/turns'))!
      const body = JSON.parse((call[1] as RequestInit).body as string)
      expect(body.prompt).toBe('Tell me more about this feature.')
      // The file's values, with the empty one left out.
      expect(body.context.feature).toEqual({
        asset_id: ASSET_ID,
        properties: { name: 'Zahle clinic', beds: 40 },
      })
    })

    it('stops sending the feature once its card is closed', async () => {
      const user = userEvent.setup()
      const { fetchMock } = await drawRoads(user, chat([done]))
      await user.click(screen.getByRole('button', { name: 'drawn feature' }))
      await screen.findByRole('dialog', { name: 'Feature of roads' })
      await user.click(screen.getByRole('button', { name: 'Close feature' }))

      await user.click(screen.getByRole('button', { name: /^Open Ask/ }))
      const panel = within(await screen.findByRole('complementary', { name: 'Ask' }))
      expect(panel.queryByText(/1 feature clicked/)).not.toBeInTheDocument()
      await user.type(panel.getByLabelText('Question'), 'What is here?{Enter}')
      await panel.findByText(/It is a clinic with 40 beds\./)

      const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/turns'))!
      const body = JSON.parse((call[1] as RequestInit).body as string)
      expect(body.context.feature).toBeUndefined()
    })
  })
})

describe('managing drawn layers', () => {
  it('hides and shows a layer without fetching again', async () => {
    const { calls } = mockFetch({
      ...session(),
      ...pane(POINT),
      [DATA_URL]: { status: 200, body: data() },
    })
    const user = userEvent.setup()
    renderApp('/map')

    await clickMap(user)
    await user.click(screen.getByRole('button', { name: /^Draw roads$/ }))
    await screen.findByRole('region', { name: 'Active layers' })
    const fetchesAfterDraw = calls.filter((call) => call === DATA_URL).length

    await user.click(screen.getByRole('checkbox', { name: 'Show roads' }))

    await waitFor(() => {
      const layer = document.querySelector(`[data-layer="asset-${ASSET_ID}-fill"]`)
      expect(layer?.getAttribute('data-visibility')).toBe('none')
      // Hidden means its dots too.
      const dots = document.querySelector(`[data-layer="asset-${ASSET_ID}-markers"]`)
      expect(dots?.getAttribute('data-visibility')).toBe('none')
      const clusters = document.querySelector(`[data-layer="asset-${ASSET_ID}-clusters"]`)
      expect(clusters?.getAttribute('data-visibility')).toBe('none')
    })
    // Visibility is a paint concern, not a data one.
    expect(calls.filter((call) => call === DATA_URL).length).toBe(fetchesAfterDraw)
  })

  it('turns the bubbles off and on with the Bubble view button, and remembers it', async () => {
    window.localStorage.removeItem('map.bubbles')
    mockFetch({
      ...session(),
      ...pane(POINT),
      [DATA_URL]: { status: 200, body: data() },
    })
    const user = userEvent.setup()
    renderApp('/map')
    await clickMap(user)
    await user.click(screen.getByRole('button', { name: /^Draw roads$/ }))
    const button = screen.getByRole('button', { name: /bubble view on/i })
    expect(button).toHaveAttribute('aria-pressed', 'true')

    await user.click(button)

    await waitFor(() => {
      const clusters = document.querySelector(`[data-layer="asset-${ASSET_ID}-clusters"]`)
      expect(clusters?.getAttribute('data-visibility')).toBe('none')
    })
    const dots = document.querySelector(`[data-layer="asset-${ASSET_ID}-markers"]`)
    expect(dots?.getAttribute('data-visibility')).toBe('none')
    // The shapes themselves stay.
    const fill = document.querySelector(`[data-layer="asset-${ASSET_ID}-fill"]`)
    expect(fill?.getAttribute('data-visibility')).toBe('visible')
    expect(window.localStorage.getItem('map.bubbles')).toBe('off')

    await user.click(screen.getByRole('button', { name: /bubble view off/i }))
    await waitFor(() => {
      const clusters = document.querySelector(`[data-layer="asset-${ASSET_ID}-clusters"]`)
      expect(clusters?.getAttribute('data-visibility')).toBe('visible')
    })
  })

  it('removes one layer and clears them all', async () => {
    mockFetch({
      ...session(),
      ...pane(POINT),
      [DATA_URL]: { status: 200, body: data() },
      [OTHER_DATA_URL]: { status: 200, body: { ...data(), asset_id: OTHER_ID } },
    })
    const user = userEvent.setup()
    renderApp('/map')

    await clickMap(user)
    await user.click(screen.getByRole('button', { name: /^Draw roads$/ }))
    await user.click(await screen.findByRole('button', { name: /^Draw rivers$/ }))
    await screen.findByText('Layers · 2')

    await user.click(screen.getByRole('button', { name: 'Remove roads' }))
    await screen.findByText('Layers · 1')
    expect(document.querySelector(`[data-source="asset-${ASSET_ID}"]`)).toBeFalsy()

    await user.click(screen.getByRole('button', { name: 'Clear all' }))

    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Active layers' })).not.toBeInTheDocument()
    })
    expect(document.querySelector(`[data-source="asset-${OTHER_ID}"]`)).toBeFalsy()
  })

  it('keeps layers when the selection is cleared', async () => {
    mockFetch({
      ...session(),
      ...pane(POINT),
      [DATA_URL]: { status: 200, body: data() },
      [`GET /api/map/assets/${ASSET_ID}`]: {
        status: 200,
        body: {
          asset_id: ASSET_ID,
          name: 'roads',
          data_type: 'vector',
          metadata: {},
          footprint: null,
        },
      },
    })
    const user = userEvent.setup()
    renderApp('/map')

    await clickMap(user)
    await user.click(screen.getByRole('button', { name: /^Draw roads$/ }))
    await screen.findByRole('region', { name: 'Active layers' })

    // Select the asset, then clear it. The layer is not part of the selection
    // and must survive both (docs/adr/008).
    await user.click(screen.getByRole('button', { name: 'Details for roads' }))
    await user.click(await screen.findByRole('button', { name: 'Clear' }))

    expect(screen.getByRole('region', { name: 'Active layers' })).toBeInTheDocument()
    expect(document.querySelector(`[data-source="asset-${ASSET_ID}"]`)).toBeTruthy()
  })
})

describe('when the lake fails', () => {
  it('says so on the layer, and keeps the layer', async () => {
    mockFetch({
      ...session(),
      ...pane(POINT),
      [DATA_URL]: { status: 503, body: { detail: 'The data lake is unreachable' } },
    })
    const user = userEvent.setup()
    renderApp('/map')

    await clickMap(user)
    await user.click(screen.getByRole('button', { name: /^Draw roads$/ }))

    // The failure belongs to the layer, not to the moment: the layer is read
    // again on every move, so a toast per failed pan would be noise.
    expect(await screen.findByText('Could not read this layer')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Active layers' })).toBeInTheDocument()
  })
})

describe('an asset linked from the Assets page', () => {
  const DETAIL_URL = `GET /api/map/assets/${ASSET_ID}`

  function detail() {
    return {
      asset_id: ASSET_ID,
      name: 'roads',
      data_type: 'vector',
      metadata: { source_uri: 's3://geobase-silver/vector/roads.parquet' },
      footprint: {
        type: 'Polygon',
        coordinates: [
          [
            [13.5, 50.9],
            [14.0, 50.9],
            [14.0, 51.2],
            [13.5, 51.2],
            [13.5, 50.9],
          ],
        ],
      },
    }
  }

  it('opens its metadata with no point clicked', async () => {
    // The panel used to need a point click behind it; a link has none.
    mockFetch({ ...session(), [DETAIL_URL]: { status: 200, body: detail() } })
    renderApp(`/map?asset=${ASSET_ID}`)

    const panel = await screen.findByRole('complementary', { name: 'Selected asset' })
    expect(within(panel).getByText('source_uri')).toBeInTheDocument()
  })

  it('draws its footprint', async () => {
    mockFetch({ ...session(), [DETAIL_URL]: { status: 200, body: detail() } })
    renderApp(`/map?asset=${ASSET_ID}`)

    await waitFor(() => {
      expect(document.querySelector('[data-source="footprint"]')).toBeTruthy()
    })
  })

  it('stays cleared once cleared', async () => {
    // Clearing has to drop the parameter too, or the link re-selects the asset
    // on the very next render.
    mockFetch({ ...session(), [DETAIL_URL]: { status: 200, body: detail() } })
    const user = userEvent.setup()
    renderApp(`/map?asset=${ASSET_ID}`)

    const panel = await screen.findByRole('complementary', { name: 'Selected asset' })
    await user.click(within(panel).getByRole('button', { name: 'Clear' }))

    await waitFor(() => {
      expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
    })
  })

  it('draws its features from the metadata pane, with no map click', async () => {
    // The whole point of the link: an asset reached from the Assets page never
    // passes through the point list, so the pane has to be able to draw.
    mockFetch({
      ...session(),
      [DETAIL_URL]: { status: 200, body: detail() },
      [DATA_URL]: { status: 200, body: data() },
    })
    const user = userEvent.setup()
    renderApp(`/map?asset=${ASSET_ID}`)

    const panel = await screen.findByRole('complementary', { name: 'Selected asset' })
    await user.click(within(panel).getByRole('button', { name: 'Draw' }))

    await waitFor(() => {
      expect(document.querySelector(`[data-source="asset-${ASSET_ID}"]`)).toBeTruthy()
    })
  })

  it('says so once an asset is already drawn', async () => {
    mockFetch({
      ...session(),
      [DETAIL_URL]: { status: 200, body: detail() },
      [DATA_URL]: { status: 200, body: data() },
    })
    const user = userEvent.setup()
    renderApp(`/map?asset=${ASSET_ID}`)

    const panel = await screen.findByRole('complementary', { name: 'Selected asset' })
    await user.click(within(panel).getByRole('button', { name: 'Draw' }))

    expect(await within(panel).findByRole('button', { name: 'Redraw' })).toBeInTheDocument()
  })

  it('reports an asset that has nothing to draw, rather than failing quietly', async () => {
    mockFetch({
      ...session(),
      [DETAIL_URL]: { status: 200, body: detail() },
      [DATA_URL]: { status: 404, body: {} },
    })
    const user = userEvent.setup()
    renderApp(`/map?asset=${ASSET_ID}`)

    const panel = await screen.findByRole('complementary', { name: 'Selected asset' })
    await user.click(within(panel).getByRole('button', { name: 'Draw' }))

    expect(await screen.findByText('No vector data to draw')).toBeInTheDocument()
  })

  it('drops the coverage box once the data itself is on the map', async () => {
    // The box stands in for data you cannot see. Leaving it up once you can
    // outlines the very thing it was describing.
    mockFetch({
      ...session(),
      [DETAIL_URL]: { status: 200, body: detail() },
      [DATA_URL]: { status: 200, body: data() },
    })
    const user = userEvent.setup()
    renderApp(`/map?asset=${ASSET_ID}`)

    await waitFor(() => {
      expect(document.querySelector('[data-source="footprint"]')).toBeTruthy()
    })

    const panel = await screen.findByRole('complementary', { name: 'Selected asset' })
    await user.click(within(panel).getByRole('button', { name: 'Draw' }))

    await waitFor(() => {
      expect(document.querySelector(`[data-source="asset-${ASSET_ID}"]`)).toBeTruthy()
    })
    expect(document.querySelector('[data-source="footprint"]')).toBeNull()
  })

  it('brings the coverage box back when the data is hidden', async () => {
    mockFetch({
      ...session(),
      [DETAIL_URL]: { status: 200, body: detail() },
      [DATA_URL]: { status: 200, body: data() },
    })
    const user = userEvent.setup()
    renderApp(`/map?asset=${ASSET_ID}`)

    const panel = await screen.findByRole('complementary', { name: 'Selected asset' })
    await user.click(within(panel).getByRole('button', { name: 'Draw' }))
    await waitFor(() => {
      expect(document.querySelector('[data-source="footprint"]')).toBeNull()
    })

    // Hiding the layer leaves nothing to see again, so the box is useful again.
    await user.click(screen.getByRole('checkbox', { name: /roads/i }))

    await waitFor(() => {
      expect(document.querySelector('[data-source="footprint"]')).toBeTruthy()
    })
  })

  it('frames the view on the asset it was sent to', async () => {
    mockFetch({ ...session(), [DETAIL_URL]: { status: 200, body: detail() } })
    renderApp(`/map?asset=${ASSET_ID}`)

    await screen.findByRole('complementary', { name: 'Selected asset' })
    await waitFor(() => expect(camera.fitBounds).toHaveBeenCalled())

    const [box] = camera.fitBounds.mock.calls[0]
    expect(box).toEqual([
      [13.5, 50.9],
      [14.0, 51.2],
    ])
  })

  it('does not zoom past the basemap for an asset that covers a single point', async () => {
    // A coverage with no area is real data — and fitBounds answers it with
    // maximum zoom, far past the deepest tile there is, leaving a blank
    // screen that reads as a broken map.
    const pointFootprint = {
      ...detail(),
      footprint: {
        type: 'Polygon',
        coordinates: [
          [
            [35.7, 33.9],
            [35.7, 33.9],
            [35.7, 33.9],
            [35.7, 33.9],
            [35.7, 33.9],
          ],
        ],
      },
    }
    mockFetch({ ...session(), [DETAIL_URL]: { status: 200, body: pointFootprint } })
    renderApp(`/map?asset=${ASSET_ID}`)

    await screen.findByRole('complementary', { name: 'Selected asset' })
    await waitFor(() => expect(camera.fitBounds).toHaveBeenCalled())

    const [box, options] = camera.fitBounds.mock.calls[0]
    expect(box).toEqual([
      [35.7, 33.9],
      [35.7, 33.9],
    ])
    expect(options.maxZoom).toBeLessThanOrEqual(16)
  })

  it('asks the catalog once, not once per render', async () => {
    const { calls } = mockFetch({
      ...session(),
      [DETAIL_URL]: { status: 200, body: detail() },
    })
    renderApp(`/map?asset=${ASSET_ID}`)

    await screen.findByRole('complementary', { name: 'Selected asset' })
    expect(calls.filter((call) => call === DETAIL_URL)).toHaveLength(1)
  })
})

describe('drawing an area', () => {
  it('offers draw area as a third mode', async () => {
    mockFetch(session())
    renderApp('/map')

    const modes = await screen.findByRole('radiogroup', { name: 'Map mode' })
    expect(
      within(modes)
        .getAllByRole('radio')
        .map((mode) => mode.textContent),
    ).toEqual(['Navigate', 'Point', 'Draw area', 'Semantic'])
  })

  it('lists the assets overlapping the drawn area', async () => {
    const { calls } = mockFetch({
      ...session(),
      ...pane(AREA),
    })
    const user = userEvent.setup()
    renderApp('/map')

    await drawArea(user)

    const panel = await screen.findByRole('complementary', { name: 'Assets in this area' })
    expect(within(panel).getByText('Road network')).toBeInTheDocument()
    await openDataset(user)
    expect(within(panel).getByText('roads')).toBeInTheDocument()
    // The area replaced the point: the point question was never asked.
    expect(calls).not.toContain(POINT_URL)
  })

  it('reads a drawn layer for the area, not the window', async () => {
    const { calls } = mockFetch({
      ...session(),
      ...pane(AREA),
      [areaDataUrl(ASSET_ID)]: { status: 200, body: data() },
    })
    const user = userEvent.setup()
    renderApp('/map')

    await drawArea(user)
    await openDataset(user)
    await user.click(screen.getByRole('button', { name: /^Draw roads$/ }))

    await waitFor(() => expect(calls).toContain(areaDataUrl(ASSET_ID)))
    expect(calls).not.toContain(DATA_URL)
  })

  it('does not read again when the map moves, while an area is set', async () => {
    const { calls } = mockFetch({
      ...session(),
      ...pane(AREA),
      [areaDataUrl(ASSET_ID)]: { status: 200, body: data() },
    })
    const user = userEvent.setup()
    renderApp('/map')

    await drawArea(user)
    await openDataset(user)
    await user.click(screen.getByRole('button', { name: /^Draw roads$/ }))
    await waitFor(() => expect(calls).toContain(areaDataUrl(ASSET_ID)))
    const before = calls.length

    // Far away — a whole new window, which would be a new read without an area.
    await moveTo(user, [20.0, 40.0, 20.5, 40.3])

    expect(calls.length).toBe(before)
  })

  it('tells the user to draw a smaller area, not to zoom in', async () => {
    // Zooming changes nothing when the area is what is read, so "zoom in"
    // would be advice that does not work.
    const more = data({ next_cursor: 999 })
    mockFetch({
      ...session(),
      ...pane(AREA),
      [areaDataUrl(ASSET_ID)]: { status: 200, body: more },
      [areaDataUrl(ASSET_ID, 999)]: { status: 200, body: more },
    })
    const user = userEvent.setup()
    renderApp('/map')

    await drawArea(user)
    await openDataset(user)
    await user.click(screen.getByRole('button', { name: /^Draw roads$/ }))

    expect(await screen.findByText(/draw a smaller area for the rest/)).toBeInTheDocument()
    expect(screen.queryByText(/zoom in for the rest/)).not.toBeInTheDocument()
  })

  it('outlines the area on the map, and clearing it removes the outline', async () => {
    mockFetch({
      ...session(),
      ...pane(AREA),
    })
    const user = userEvent.setup()
    renderApp('/map')

    await drawArea(user)
    await waitFor(() => expect(document.querySelector('[data-source="drawn-area"]')).toBeTruthy())

    await user.click(screen.getByRole('button', { name: 'Clear area' }))

    expect(document.querySelector('[data-source="drawn-area"]')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Clear area' })).not.toBeInTheDocument()
  })

  it('clicking a point clears the area, and layers follow the map again', async () => {
    const { calls } = mockFetch({
      ...session(),
      ...pane(AREA),
      ...pane(POINT),
      [areaDataUrl(ASSET_ID)]: { status: 200, body: data() },
      [DATA_URL]: { status: 200, body: data() },
    })
    const user = userEvent.setup()
    renderApp('/map')

    await drawArea(user)
    await openDataset(user)
    await user.click(screen.getByRole('button', { name: /^Draw roads$/ }))
    await waitFor(() => expect(calls).toContain(areaDataUrl(ASSET_ID)))

    // A point and an area are one selection: choosing the point drops the area.
    await user.click(screen.getByRole('radio', { name: 'Point' }))
    // Not `clickMap`, which waits for a "Draw roads" button: roads is already
    // drawn here, so its row rightly offers "Redraw roads" instead.
    await user.click(screen.getByRole('button', { name: 'map surface' }))

    expect(document.querySelector('[data-source="drawn-area"]')).toBeNull()
    expect(
      await screen.findByRole('complementary', { name: 'Assets at this point' }),
    ).toBeInTheDocument()
    // The drawn layer survives (docs/adr/008) and is read for the window again.
    await waitFor(() => expect(calls).toContain(DATA_URL))
  })

  it('leaves the area alone when only the mode changes', async () => {
    // So you can switch to navigate and pan around the area you drew.
    mockFetch({
      ...session(),
      ...pane(AREA),
    })
    const user = userEvent.setup()
    renderApp('/map')

    await drawArea(user)
    await user.click(screen.getByRole('radio', { name: 'Navigate' }))

    expect(document.querySelector('[data-source="drawn-area"]')).toBeTruthy()
  })
})

describe('browsing a place by dataset', () => {
  it('lists the datasets here first, and a dataset opens to its files', async () => {
    mockFetch({ ...session(), ...pane(POINT) })
    const user = userEvent.setup()
    renderApp('/map')

    await user.click(await screen.findByRole('button', { name: 'map surface' }))

    const panel = await screen.findByRole('complementary', { name: 'Assets at this point' })
    expect(within(panel).getByText('vector 2')).toBeInTheDocument()
    // A data type means nothing until a dataset is chosen, so none is offered.
    expect(within(panel).queryByRole('radiogroup', { name: 'Data type' })).toBeNull()

    await openDataset(user)
    expect(within(panel).getByRole('heading', { name: 'Road network' })).toBeInTheDocument()
    expect(within(panel).getByText('rivers')).toBeInTheDocument()
  })

  it('hides the pane to show the map under it, and shows it again where it was', async () => {
    mockFetch({ ...session(), ...pane(POINT) })
    const user = userEvent.setup()
    renderApp('/map')
    await user.click(await screen.findByRole('button', { name: 'map surface' }))
    const panel = await screen.findByRole('complementary', { name: 'Assets at this point' })
    await openDataset(user)

    await user.click(within(panel).getByRole('button', { name: 'Hide datasets' }))
    expect(screen.queryByRole('complementary', { name: 'Assets at this point' })).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Show datasets' }))
    const shown = screen.getByRole('complementary', { name: 'Assets at this point' })
    // Nothing was cleared: the dataset that was open is still open.
    expect(within(shown).getByRole('heading', { name: 'Road network' })).toBeInTheDocument()
  })

  it('searches dataset names, then the files of the one opened, separately', async () => {
    const { calls } = mockFetch({
      ...session(),
      ...pane(POINT),
      [datasetsUrl(POINT, 'road')]: { status: 200, body: datasets() },
      [filesUrl(POINT, { q: 'highway' })]: { status: 200, body: files() },
    })
    const user = userEvent.setup()
    renderApp('/map')

    await user.click(await screen.findByRole('button', { name: 'map surface' }))
    await user.type(await screen.findByLabelText('Search datasets'), 'road')
    await waitFor(() => expect(calls).toContain(datasetsUrl(POINT, 'road')))

    await openDataset(user)
    // A new level, a new search: the dataset search is not carried in.
    const box = screen.getByLabelText('Search Road network')
    expect(box).toHaveValue('')
    await user.type(box, 'highway')
    await waitFor(() => expect(calls).toContain(filesUrl(POINT, { q: 'highway' })))

    // Back out, and the dataset search is as it was left.
    await user.click(screen.getByRole('button', { name: 'Datasets' }))
    expect(await screen.findByLabelText('Search datasets')).toHaveValue('road')
  })

  it('chooses between the data types the dataset holds here', async () => {
    const mixed = {
      ...files(),
      data_type_counts: [
        { data_type: 'raster', count: 1 },
        { data_type: 'vector', count: 2 },
      ],
    }
    const { calls } = mockFetch({
      ...session(),
      [datasetsUrl(POINT)]: { status: 200, body: datasets() },
      [filesUrl(POINT)]: { status: 200, body: mixed },
      [filesUrl(POINT, { data_type: ['raster'] })]: { status: 200, body: mixed },
    })
    const user = userEvent.setup()
    renderApp('/map')

    await clickMap(user)

    const toggle = screen.getByRole('radiogroup', { name: 'Data type' })
    expect(
      within(toggle)
        .getAllByRole('radio')
        .map((option) => option.textContent),
    ).toEqual(['All', 'raster 1', 'vector 2'])
    expect(within(toggle).getByRole('radio', { name: 'All' })).toHaveAttribute(
      'aria-checked',
      'true',
    )

    await user.click(within(toggle).getByRole('radio', { name: 'raster 1' }))
    await waitFor(() => expect(calls).toContain(filesUrl(POINT, { data_type: ['raster'] })))
  })

  it('returns to the same files when a selected file is cleared', async () => {
    mockFetch({
      ...session(),
      ...pane(POINT),
      [filesUrl(POINT, { q: 'ro' })]: { status: 200, body: files() },
      [`GET /api/map/assets/${ASSET_ID}`]: {
        status: 200,
        body: {
          asset_id: ASSET_ID,
          name: 'roads',
          data_type: 'vector',
          metadata: {},
          footprint: null,
        },
      },
    })
    const user = userEvent.setup()
    renderApp('/map')

    await clickMap(user)
    await user.type(screen.getByLabelText('Search Road network'), 'ro')
    await user.click(screen.getByRole('button', { name: 'Details for roads' }))
    await user.click(await screen.findByRole('button', { name: 'Clear' }))

    expect(await screen.findByLabelText('Search Road network')).toHaveValue('ro')
  })

  it('starts again at the datasets for a new place', async () => {
    mockFetch({ ...session(), ...pane(POINT), ...pane(AREA) })
    const user = userEvent.setup()
    renderApp('/map')

    await clickMap(user)
    await drawArea(user)

    const panel = await screen.findByRole('complementary', { name: 'Assets in this area' })
    expect(within(panel).getByRole('button', { name: 'Open Road network' })).toBeInTheDocument()
    expect(within(panel).getByLabelText('Search datasets')).toHaveValue('')
  })

  it('keeps the search box when a search fails, and says so', async () => {
    mockFetch({
      ...session(),
      ...pane(POINT),
      [datasetsUrl(POINT, 'r')]: { status: 500, body: {} },
    })
    const user = userEvent.setup()
    renderApp('/map')

    await user.click(await screen.findByRole('button', { name: 'map surface' }))
    await user.type(await screen.findByLabelText('Search datasets'), 'r')

    expect(await screen.findByText('The datasets could not be loaded.')).toBeInTheDocument()
    expect(screen.getByLabelText('Search datasets')).toHaveValue('r')
  })

  it('says a dataset search matched nothing, rather than closing the pane', async () => {
    mockFetch({
      ...session(),
      ...pane(POINT),
      [datasetsUrl(POINT, 'zzz')]: { status: 200, body: { results: [] } },
    })
    const user = userEvent.setup()
    renderApp('/map')

    await user.click(await screen.findByRole('button', { name: 'map surface' }))
    await user.type(await screen.findByLabelText('Search datasets'), 'zzz')

    expect(await screen.findByText('No datasets here match “zzz”.')).toBeInTheDocument()
  })
})

describe('the detail pane', () => {
  const DETAIL_URL = `GET /api/map/assets/${ASSET_ID}`

  function detail() {
    return {
      asset_id: ASSET_ID,
      name: 'roads',
      data_type: 'vector',
      metadata: {
        format: 'geoparquet',
        feature_count: 2,
        columns: [
          { name: 'highway', dtype: 'string' },
          { name: 'oneway', dtype: 'bool' },
        ],
      },
      footprint: null,
    }
  }

  it('shows plain values, and keeps structured ones for the expanded pane', async () => {
    mockFetch({ ...session(), [DETAIL_URL]: { status: 200, body: detail() } })
    renderApp(`/map?asset=${ASSET_ID}`)

    const panel = await screen.findByRole('complementary', { name: 'Selected asset' })
    expect(within(panel).getByRole('heading', { name: 'roads' })).toBeInTheDocument()
    expect(within(panel).getByText('feature_count')).toBeInTheDocument()
    expect(within(panel).queryByRole('table')).toBeNull()
    // Never a line of JSON, in either size.
    expect(within(panel).queryByText(/"dtype"/)).toBeNull()
    expect(within(panel).getByRole('button', { name: '1 more field · Expand' })).toBeInTheDocument()
  })

  it('widens when expanded, and shows the columns as a table', async () => {
    mockFetch({ ...session(), [DETAIL_URL]: { status: 200, body: detail() } })
    const user = userEvent.setup()
    renderApp(`/map?asset=${ASSET_ID}`)

    const panel = await screen.findByRole('complementary', { name: 'Selected asset' })
    const narrow = panel.className
    await user.click(within(panel).getByRole('button', { name: 'Expand details' }))

    expect(panel.className).not.toBe(narrow)
    const columns = within(panel).getByRole('region', { name: 'columns' })
    const table = within(columns).getByRole('table')
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(['name', 'dtype'])
    expect(within(table).getAllByRole('row')).toHaveLength(3)
    expect(within(table).getByText('highway')).toBeInTheDocument()

    await user.click(within(panel).getByRole('button', { name: 'Collapse details' }))
    expect(within(panel).queryByRole('table')).toBeNull()
    expect(panel.className).toBe(narrow)
  })
})

/** The fourth mode: a question, and the assets closest to it (docs/adr/018). */
describe('semantic search', () => {
  const DOC_ID = 'cccccccc-dddd-eeee-ffff-000000000000'
  const DOC_NAME = 'Beirut airport - Case Study - TiSO.pdf'
  const QUESTION = 'airport security'
  const MATCHES_URL = `GET ${getCatalogSimilarAssetsUrl({ q: QUESTION, limit: MATCHES })}`
  const PDF_URL = `GET /api/catalog/assets/${DOC_ID}/pdf`
  const ROADS_DETAIL_URL = `GET ${getMapAssetDetailUrl(ASSET_ID)}`

  /** A matched document: no coverage of its own, and none in its dataset either. */
  function documentMatch(overrides: Record<string, unknown> = {}) {
    return {
      ...asset(DOC_ID, DOC_NAME),
      data_type: 'document',
      format: 'pdf',
      dataset: 'airports',
      dataset_label: 'Airports',
      topic_path: 'airports',
      bytes: 0,
      bbox: null,
      document: { title: 'TISO solutions', pages: 8, pdf: true },
      score: 0.71,
      dataset_bbox: null,
      ...overrides,
    }
  }

  /** A matched vector file. Its dataset's coverage rides along, unused by the pane for now. */
  function roadsMatch() {
    return {
      ...asset(ASSET_ID, 'roads'),
      document: null,
      score: 0.5,
      dataset_bbox: [35.1, 33.0, 36.6, 34.7],
    }
  }

  function answered(results: unknown[]) {
    return { [MATCHES_URL]: { status: 200, body: { embedder: 'bge', results } } }
  }

  function roadsDetail() {
    return {
      asset_id: ASSET_ID,
      name: 'roads',
      data_type: 'vector',
      metadata: { format: 'geoparquet' },
      footprint: null,
    }
  }

  /** Switch to Semantic, type the question, send it, and hand back the pane. */
  async function ask(user: ReturnType<typeof userEvent.setup>, text = QUESTION) {
    await user.click(await screen.findByRole('radio', { name: 'Semantic' }))
    const panel = await screen.findByRole('complementary', { name: 'Semantic search' })
    await user.type(within(panel).getByLabelText('Describe what you are looking for'), text)
    await user.click(within(panel).getByRole('button', { name: 'Search' }))
    return panel
  }

  afterEach(() => {
    vi.restoreAllMocks()
    forgetTab()
  })

  it('asks nothing until the question is sent, and nothing for a click', async () => {
    const { calls } = mockFetch(session())
    const user = userEvent.setup()
    renderApp('/map')

    await user.click(await screen.findByRole('radio', { name: 'Semantic' }))
    const panel = await screen.findByRole('complementary', { name: 'Semantic search' })
    await user.type(within(panel).getByLabelText('Describe what you are looking for'), 'airport')
    // One request per question, on submit — never one per keystroke.
    expect(calls.some((call) => call.includes('/assets/similar'))).toBe(false)

    // A click in this mode belongs to the map, like Navigate.
    await user.click(screen.getByRole('button', { name: 'map surface' }))
    expect(calls).not.toContain(POINT_URL)
  })

  it('lists the matches for a question, best first', async () => {
    const { calls } = mockFetch({ ...session(), ...answered([documentMatch(), roadsMatch()]) })
    const user = userEvent.setup()
    renderApp('/map')

    const panel = await ask(user)

    expect(await within(panel).findByText('Matches · 2')).toBeInTheDocument()
    expect(calls.filter((call) => call === MATCHES_URL)).toHaveLength(1)
    const rows = within(panel)
      .getAllByRole('button', { name: /^Details for / })
      .map((row) => row.getAttribute('aria-label'))
    expect(rows).toEqual([`Details for ${DOC_NAME}`, 'Details for roads'])
    // A match is not inside a dataset the way a point's files are, so the
    // row says which one it is in; and a document's format is its file's.
    expect(within(panel).getByText('Airports · document · pdf')).toBeInTheDocument()
    expect(within(panel).getByText('Road network · vector · geoparquet')).toBeInTheDocument()
    // Every row but a document's can be drawn, as in every other list; one
    // with nothing to draw says so when asked (specs/map.md). A document has
    // nothing to draw, so it gets Open instead, and nothing else does.
    expect(within(panel).queryByRole('button', { name: `Draw ${DOC_NAME}` })).toBeNull()
    expect(within(panel).getAllByRole('button', { name: 'Open' })).toHaveLength(1)
  })

  it("opens a matched document's PDF in a new tab", async () => {
    const tab = fakeTab()
    mockFetch({
      ...session(),
      ...answered([documentMatch()]),
      [PDF_URL]: { status: 200, blob: new Blob(['%PDF-'], { type: 'application/pdf' }) },
    })
    const user = userEvent.setup()
    renderApp('/map')
    const panel = await ask(user)

    await user.click(await within(panel).findByRole('button', { name: 'Open' }))

    expect(window.open).toHaveBeenCalledWith('', '_blank')
    await waitFor(() => expect(tab.location.href).toBe('blob:pdf'))
  })

  it('offers no PDF for a match whose PDF the catalog does not record', async () => {
    const unrecorded = documentMatch({ document: { title: null, pages: 2, pdf: false } })
    mockFetch({ ...session(), ...answered([unrecorded]) })
    const user = userEvent.setup()
    renderApp('/map')
    const panel = await ask(user)

    await within(panel).findByText('Matches · 1')
    expect(within(panel).queryByRole('button', { name: 'Open' })).toBeNull()
  })

  it('keeps the question and its matches across a switch of mode', async () => {
    mockFetch({ ...session(), ...answered([roadsMatch()]) })
    const user = userEvent.setup()
    renderApp('/map')
    const panel = await ask(user)
    await within(panel).findByText('Matches · 1')

    await user.click(screen.getByRole('radio', { name: 'Point' }))
    expect(screen.queryByRole('complementary', { name: 'Semantic search' })).toBeNull()

    await user.click(screen.getByRole('radio', { name: 'Semantic' }))
    const again = await screen.findByRole('complementary', { name: 'Semantic search' })
    expect(await within(again).findByText('Matches · 1')).toBeInTheDocument()
    expect(within(again).getByLabelText('Describe what you are looking for')).toHaveValue(QUESTION)
  })

  it("opens a match's detail, and clearing it returns to the matches", async () => {
    mockFetch({
      ...session(),
      ...answered([roadsMatch()]),
      [ROADS_DETAIL_URL]: { status: 200, body: roadsDetail() },
    })
    const user = userEvent.setup()
    renderApp('/map')
    const panel = await ask(user)

    await user.click(await within(panel).findByRole('button', { name: 'Details for roads' }))
    const detailPane = await screen.findByRole('complementary', { name: 'Selected asset' })
    expect(within(detailPane).getByRole('heading', { name: 'roads' })).toBeInTheDocument()

    await user.click(within(detailPane).getByRole('button', { name: 'Clear' }))
    const back = await screen.findByRole('complementary', { name: 'Semantic search' })
    expect(within(back).getByText('Matches · 1')).toBeInTheDocument()
  })

  it('says so when the service is unavailable', async () => {
    mockFetch({ ...session(), [MATCHES_URL]: { status: 503, body: { detail: 'no' } } })
    const user = userEvent.setup()
    renderApp('/map')
    const panel = await ask(user)

    expect(await within(panel).findByText('Semantic search is unavailable.')).toBeInTheDocument()
  })

  it('offers to try again when the search fails', async () => {
    mockFetch({ ...session(), [MATCHES_URL]: { status: 500, body: {} } })
    const user = userEvent.setup()
    renderApp('/map')
    const panel = await ask(user)

    expect(await within(panel).findByText('Matches could not be loaded.')).toBeInTheDocument()
    expect(within(panel).getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('says when nothing matches', async () => {
    mockFetch({ ...session(), ...answered([]) })
    const user = userEvent.setup()
    renderApp('/map')
    const panel = await ask(user)

    expect(await within(panel).findByText('Nothing matches that.')).toBeInTheDocument()
  })
})
