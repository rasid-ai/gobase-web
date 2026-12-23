/** What the Runs page promises: specs/runs.md and context/ui-rules.md. */

import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { mockFetch, renderApp, resetSession } from '@/test/harness'

const RUN_ID = '11111111-1111-1111-1111-111111111111'
const LIST_URL = 'GET /api/runs/?limit=25'
const DETAIL_URL = `GET /api/runs/${RUN_ID}`
const LOGS_URL = `GET /api/runs/${RUN_ID}/logs?limit=200`

function detailBody(overrides: Record<string, unknown> = {}) {
  return { ...run(), tags: [], steps: [], failure_summary: null, ...overrides }
}

function event(level: string, message: string, extra: Record<string, unknown> = {}) {
  return {
    timestamp: '2026-09-04T15:33:30+00:00',
    level,
    step_key: null,
    message,
    error: null,
    ...extra,
  }
}

function session(role: 'admin' | 'viewer') {
  return {
    'POST /api/auth/refresh': { status: 200, body: { access: 'access-token' } },
    'GET /api/auth/me': { status: 200, body: { username: `${role}1`, role } },
  }
}

function run(overrides: Record<string, unknown> = {}) {
  return {
    id: RUN_ID,
    short_id: '11111111',
    job_name: 'weekly_pipeline',
    status: 'SUCCESS',
    created_at: '2026-09-04T15:33:20+00:00',
    started_at: '2026-09-04T15:33:30+00:00',
    ended_at: '2026-09-04T15:34:30+00:00',
    duration_seconds: 60,
    trigger: { kind: 'manual', name: null },
    partition: null,
    steps_succeeded: 1,
    steps_failed: 0,
    materializations: 1,
    assets: ['catalog_ingest'],
    ...overrides,
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  resetSession()
})

describe('the run list', () => {
  it('shows each run with its status', async () => {
    mockFetch({
      ...session('viewer'),
      [LIST_URL]: { status: 200, body: { results: [run()], next_cursor: null } },
    })
    renderApp('/runs')

    expect(await screen.findByText('11111111')).toBeInTheDocument()
    // Scoped to the row: the status filter offers chips with the same words.
    const row = within(screen.getByRole('button', { expanded: false }))
    expect(row.getByText('Success')).toBeInTheDocument()
    expect(row.getByText('1 min')).toBeInTheDocument()
  })

  it('names a status Dagster added that the design system has no colour for', async () => {
    mockFetch({
      ...session('viewer'),
      [LIST_URL]: {
        status: 200,
        body: { results: [run({ status: 'CANCELED' })], next_cursor: null },
      },
    })
    renderApp('/runs')

    const row = await screen.findByRole('button', { expanded: false })
    expect(within(row).getByText('Canceled')).toBeInTheDocument()
  })

  it('does not crash on a status it has never seen', async () => {
    mockFetch({
      ...session('viewer'),
      [LIST_URL]: {
        status: 200,
        body: { results: [run({ status: 'SOME_NEW_STATE' })], next_cursor: null },
      },
    })
    renderApp('/runs')

    expect(await screen.findByText('Some new state')).toBeInTheDocument()
  })

  it('says so when there are no runs at all', async () => {
    mockFetch({
      ...session('viewer'),
      [LIST_URL]: { status: 200, body: { results: [], next_cursor: null } },
    })
    renderApp('/runs')

    expect(await screen.findByText('No runs yet')).toBeInTheDocument()
  })

  it('separates an unreachable pipeline service from a broken page', async () => {
    mockFetch({
      ...session('viewer'),
      [LIST_URL]: { status: 503, body: { detail: 'Dagster is unreachable' } },
    })
    renderApp('/runs')

    expect(await screen.findByText(/pipeline service is unreachable/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })
})

describe('opening a run', () => {
  it('loads its steps only once it is opened', async () => {
    const { calls } = mockFetch({
      ...session('viewer'),
      [LIST_URL]: { status: 200, body: { results: [run()], next_cursor: null } },
      [DETAIL_URL]: {
        status: 200,
        body: {
          ...run(),
          tags: [],
          failure_summary: null,
          steps: [
            {
              step_key: 'catalog_ingest',
              status: 'SUCCESS',
              started_at: '2026-09-04T15:33:30+00:00',
              ended_at: '2026-09-04T15:34:00+00:00',
              duration_seconds: 30,
            },
          ],
        },
      },
    })
    renderApp('/runs')

    const row = await screen.findByRole('button', { expanded: false })
    expect(calls).not.toContain(DETAIL_URL)

    await userEvent.click(row)

    expect(await screen.findByText('Catalog ingest')).toBeInTheDocument()
    expect(screen.getByText('30s')).toBeInTheDocument()
    expect(calls).toContain(DETAIL_URL)
  })

  it('puts the failure reason in front of a failed run', async () => {
    mockFetch({
      ...session('viewer'),
      [LIST_URL]: {
        status: 200,
        body: { results: [run({ status: 'FAILURE' })], next_cursor: null },
      },
      [DETAIL_URL]: {
        status: 200,
        body: {
          ...run({ status: 'FAILURE' }),
          tags: [],
          steps: [],
          failure_summary: 'rclone exited 1',
        },
      },
    })
    renderApp('/runs')

    await userEvent.click(await screen.findByRole('button', { expanded: false }))

    expect(await screen.findByText('rclone exited 1')).toBeInTheDocument()
  })
})

describe('triggering a run', () => {
  it('is invisible to a Viewer', async () => {
    mockFetch({
      ...session('viewer'),
      [LIST_URL]: { status: 200, body: { results: [run()], next_cursor: null } },
    })
    renderApp('/runs')

    await screen.findByText('11111111')
    expect(screen.queryByRole('button', { name: 'Run pipeline' })).not.toBeInTheDocument()
  })

  it('launches nothing until an Admin confirms', async () => {
    const { calls } = mockFetch({
      ...session('admin'),
      [LIST_URL]: { status: 200, body: { results: [run()], next_cursor: null } },
    })
    renderApp('/runs')

    await userEvent.click(await screen.findByRole('button', { name: 'Run pipeline' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    expect(calls).not.toContain('POST /api/runs/trigger')
  })

  it('reports the new run once the Admin confirms', async () => {
    mockFetch({
      ...session('admin'),
      [LIST_URL]: { status: 200, body: { results: [run()], next_cursor: null } },
      'POST /api/runs/trigger': { status: 202, body: { id: 'abcdef12-0000', status: 'QUEUED' } },
    })
    renderApp('/runs')

    await userEvent.click(await screen.findByRole('button', { name: 'Run pipeline' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start run' }))

    expect(await screen.findByRole('status')).toHaveTextContent('Run abcdef12 started.')
  })

  it('explains a refusal when one is already running', async () => {
    mockFetch({
      ...session('admin'),
      [LIST_URL]: { status: 200, body: { results: [run()], next_cursor: null } },
      'POST /api/runs/trigger': {
        status: 409,
        body: { detail: 'A run is already in progress', run_id: RUN_ID },
      },
    })
    renderApp('/runs')

    await userEvent.click(await screen.findByRole('button', { name: 'Run pipeline' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start run' }))

    expect(await screen.findByRole('status')).toHaveTextContent('A run is already in progress.')
  })

  it('is disabled when the pipeline service did not answer', async () => {
    // Offering to launch a run into a service that is down invites a failure
    // the user can do nothing about.
    mockFetch({
      ...session('admin'),
      [LIST_URL]: { status: 503, body: { detail: 'Dagster is unreachable' } },
    })
    renderApp('/runs')

    await screen.findByText(/pipeline service is unreachable/i)
    expect(screen.getByRole('button', { name: 'Run pipeline' })).toBeDisabled()
  })

  it('is disabled while a run is still going, mirroring the server guard', async () => {
    mockFetch({
      ...session('admin'),
      [LIST_URL]: {
        status: 200,
        body: { results: [run({ status: 'STARTED', duration_seconds: null })], next_cursor: null },
      },
    })
    renderApp('/runs')

    // Wait for the list, or the button is still in its unknown-yet state.
    await screen.findByText('11111111')
    expect(screen.getByRole('button', { name: 'Run pipeline' })).toBeDisabled()
  })
})

describe('stopping a run', () => {
  const STOP_URL = `POST /api/runs/${RUN_ID}/stop`
  const running = () => ({
    status: 200,
    body: { results: [run({ status: 'STARTED', duration_seconds: null })], next_cursor: null },
  })

  it('is invisible to a Viewer', async () => {
    mockFetch({ ...session('viewer'), [LIST_URL]: running() })
    renderApp('/runs')

    await screen.findByText('11111111')
    expect(screen.queryByRole('button', { name: 'Stop run' })).not.toBeInTheDocument()
  })

  it('is not offered when no run is in progress', async () => {
    mockFetch({
      ...session('admin'),
      [LIST_URL]: { status: 200, body: { results: [run()], next_cursor: null } },
    })
    renderApp('/runs')

    await screen.findByText('11111111')
    expect(screen.queryByRole('button', { name: 'Stop run' })).not.toBeInTheDocument()
  })

  it('stops nothing until an Admin confirms', async () => {
    const { calls } = mockFetch({ ...session('admin'), [LIST_URL]: running() })
    renderApp('/runs')

    await userEvent.click(await screen.findByRole('button', { name: 'Stop run' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Stop run 11111111?')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep running' }))

    expect(calls).not.toContain(STOP_URL)
  })

  it('asks the API to stop that run once the Admin confirms', async () => {
    const { calls } = mockFetch({
      ...session('admin'),
      [LIST_URL]: running(),
      [STOP_URL]: { status: 202, body: { id: RUN_ID, status: 'CANCELING' } },
    })
    renderApp('/runs')

    await userEvent.click(await screen.findByRole('button', { name: 'Stop run' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stop run' }))

    expect(await screen.findByRole('status')).toHaveTextContent('Run 11111111 is stopping.')
    expect(calls).toContain(STOP_URL)
  })

  it('says so when the run had already ended', async () => {
    mockFetch({
      ...session('admin'),
      [LIST_URL]: running(),
      [STOP_URL]: {
        status: 409,
        body: { detail: 'This run is not in progress', status: 'SUCCESS' },
      },
    })
    renderApp('/runs')

    await userEvent.click(await screen.findByRole('button', { name: 'Stop run' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stop run' }))

    expect(await screen.findByRole('status')).toHaveTextContent('Run 11111111 had already ended.')
  })

  it('reports that nothing was stopped when the pipeline service is down', async () => {
    mockFetch({
      ...session('admin'),
      [LIST_URL]: running(),
      [STOP_URL]: { status: 503, body: { detail: 'Dagster is unreachable' } },
    })
    renderApp('/runs')

    await userEvent.click(await screen.findByRole('button', { name: 'Stop run' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stop run' }))

    expect(await screen.findByRole('status')).toHaveTextContent('the run was not stopped')
  })
})

describe('the event log', () => {
  it('is not fetched until it is asked for', async () => {
    const { calls } = mockFetch({
      ...session('viewer'),
      [LIST_URL]: { status: 200, body: { results: [run()], next_cursor: null } },
      [DETAIL_URL]: { status: 200, body: detailBody() },
      [LOGS_URL]: {
        status: 200,
        body: { events: [event('INFO', 'hello')], next_cursor: 'c1', has_more: false },
      },
    })
    renderApp('/runs')

    await userEvent.click(await screen.findByRole('button', { expanded: false }))
    await screen.findByText('Show event log')
    expect(calls).not.toContain(LOGS_URL)

    await userEvent.click(screen.getByRole('button', { name: 'Show event log' }))

    expect(await screen.findByText('hello')).toBeInTheDocument()
    expect(calls).toContain(LOGS_URL)
  })

  it('hides debug noise by default and can show it', async () => {
    mockFetch({
      ...session('viewer'),
      [LIST_URL]: { status: 200, body: { results: [run()], next_cursor: null } },
      [DETAIL_URL]: { status: 200, body: detailBody() },
      [LOGS_URL]: {
        status: 200,
        body: {
          events: [event('DEBUG', 'internal chatter'), event('INFO', 'started')],
          next_cursor: 'c1',
          has_more: false,
        },
      },
    })
    renderApp('/runs')

    await userEvent.click(await screen.findByRole('button', { expanded: false }))
    await userEvent.click(await screen.findByRole('button', { name: 'Show event log' }))

    expect(await screen.findByText('started')).toBeInTheDocument()
    expect(screen.queryByText('internal chatter')).not.toBeInTheDocument()
    expect(screen.getByText('1 hidden by this level')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'All', pressed: false }))
    expect(await screen.findByText('internal chatter')).toBeInTheDocument()
  })

  it('labels an event Dagster sent with no message at all', async () => {
    mockFetch({
      ...session('viewer'),
      [LIST_URL]: { status: 200, body: { results: [run()], next_cursor: null } },
      [DETAIL_URL]: { status: 200, body: detailBody() },
      [LOGS_URL]: {
        status: 200,
        body: { events: [event('INFO', '   ')], next_cursor: 'c1', has_more: false },
      },
    })
    renderApp('/runs')

    await userEvent.click(await screen.findByRole('button', { expanded: false }))
    await userEvent.click(await screen.findByRole('button', { name: 'Show event log' }))

    expect(await screen.findByText('no message')).toBeInTheDocument()
  })

  it('shows an error event stack on request', async () => {
    mockFetch({
      ...session('viewer'),
      [LIST_URL]: { status: 200, body: { results: [run()], next_cursor: null } },
      [DETAIL_URL]: { status: 200, body: detailBody() },
      [LOGS_URL]: {
        status: 200,
        body: {
          events: [
            event('ERROR', 'step failed', {
              error: { message: 'rclone exited 1', stack: ['  File "x.py", line 1\n'] },
            }),
          ],
          next_cursor: 'c1',
          has_more: false,
        },
      },
    })
    renderApp('/runs')

    await userEvent.click(await screen.findByRole('button', { expanded: false }))
    await userEvent.click(await screen.findByRole('button', { name: 'Show event log' }))

    expect(await screen.findByText('rclone exited 1')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Show stack' }))
    expect(screen.getByText(/File "x.py"/)).toBeInTheDocument()
  })
})

describe('filtering and paging', () => {
  it('asks the API for the statuses behind a chip', async () => {
    const { calls } = mockFetch({
      ...session('viewer'),
      [LIST_URL]: { status: 200, body: { results: [run()], next_cursor: null } },
      'GET /api/runs/?limit=25&status=SUCCESS': {
        status: 200,
        body: { results: [run()], next_cursor: null },
      },
    })
    renderApp('/runs')

    await screen.findByText('11111111')
    await userEvent.click(screen.getByRole('button', { name: 'Success', pressed: false }))

    await vi.waitFor(() => expect(calls).toContain('GET /api/runs/?limit=25&status=SUCCESS'))
  })

  it('says a filter matched nothing rather than claiming there are no runs', async () => {
    mockFetch({
      ...session('viewer'),
      [LIST_URL]: { status: 200, body: { results: [run()], next_cursor: null } },
      'GET /api/runs/?limit=25&status=FAILURE': {
        status: 200,
        body: { results: [], next_cursor: null },
      },
    })
    renderApp('/runs')

    await screen.findByText('11111111')
    await userEvent.click(screen.getByRole('button', { name: 'Failed', pressed: false }))

    expect(await screen.findByText('No runs match this filter')).toBeInTheDocument()
  })

  it('loads the next page with the cursor the last one returned', async () => {
    const second = { ...run(), id: '22222222-2222-2222-2222-222222222222', short_id: '22222222' }
    mockFetch({
      ...session('viewer'),
      [LIST_URL]: { status: 200, body: { results: [run()], next_cursor: RUN_ID } },
      [`GET /api/runs/?limit=25&cursor=${RUN_ID}`]: {
        status: 200,
        body: { results: [second], next_cursor: null },
      },
    })
    renderApp('/runs')

    await screen.findByText('11111111')
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))

    expect(await screen.findByText('22222222')).toBeInTheDocument()
    // The first page is kept, not replaced.
    expect(screen.getByText('11111111')).toBeInTheDocument()
  })

  it('offers no Load more when the API says there is no next page', async () => {
    mockFetch({
      ...session('viewer'),
      [LIST_URL]: { status: 200, body: { results: [run()], next_cursor: null } },
    })
    renderApp('/runs')

    await screen.findByText('11111111')
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument()
  })
})

describe('progress and a live log', () => {
  const PROGRESS_URL = `GET /api/runs/${RUN_ID}/progress`
  const step = (key: string, status: string) => ({
    step_key: key,
    status,
    started_at: '2026-09-04T15:33:30+00:00',
    ended_at: null,
    duration_seconds: null,
  })
  const numbers = (done: number, overrides: Record<string, unknown> = {}) => ({
    ...step('silver_documents', 'IN_PROGRESS'),
    total: 400,
    done,
    left: 400 - done,
    counts: { made: done - 2, moved: 0, unchanged: 0, failed: 2 },
    seconds_per_file: 3,
    seconds_left: (400 - done) * 3,
    finish_at: '2026-09-04T16:30:00+00:00',
    updated_at: '2026-09-04T16:00:00+00:00',
    ...overrides,
  })
  const progress = (live: boolean, done: number) => ({
    run_status: live ? 'STARTED' : 'SUCCESS',
    live,
    steps: [numbers(done)],
    steps_done: live ? 1 : 2,
    steps_started: 2,
    files: { total: 400, done },
  })

  it('shows files done and left for each silver step', async () => {
    mockFetch({
      ...session('viewer'),
      [LIST_URL]: { status: 200, body: { results: [run()], next_cursor: null } },
      [DETAIL_URL]: { status: 200, body: detailBody() },
      [PROGRESS_URL]: { status: 200, body: progress(false, 120) },
    })
    renderApp('/runs')
    await userEvent.click(await screen.findByRole('button', { expanded: false }))

    const block = await screen.findByRole('region', { name: 'Progress' })
    expect(block).toHaveTextContent('120 of 400 files checked (30%)')
    expect(within(block).getByRole('progressbar', { name: 'Silver documents' })).toHaveAttribute(
      'aria-valuenow',
      '120',
    )
    expect(block).toHaveTextContent('118 made, 2 failed')
    expect(block).toHaveTextContent('280 left')
  })

  it('asks again every few seconds while the run is live, and stops when it ends', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const routes = {
      ...session('viewer'),
      [LIST_URL]: {
        status: 200,
        body: { results: [run({ status: 'STARTED', ended_at: null })], next_cursor: null },
      },
      [DETAIL_URL]: { status: 200, body: detailBody({ status: 'STARTED' }) },
      [PROGRESS_URL]: { status: 200, body: progress(true, 100) },
    }
    const { calls } = mockFetch(routes)
    renderApp('/runs')
    await userEvent.click(await screen.findByRole('button', { expanded: false }))
    expect(await screen.findByText('Live')).toBeInTheDocument()

    routes[PROGRESS_URL] = { status: 200, body: progress(true, 200) }
    await vi.advanceTimersByTimeAsync(5000)
    await vi.waitFor(() =>
      expect(screen.getByRole('region', { name: 'Progress' })).toHaveTextContent(
        '200 of 400 files checked',
      ),
    )

    routes[PROGRESS_URL] = { status: 200, body: progress(false, 400) }
    await vi.advanceTimersByTimeAsync(5000)
    expect(await screen.findByText('Finished')).toBeInTheDocument()
    const asked = calls.filter((c) => c === PROGRESS_URL).length
    await vi.advanceTimersByTimeAsync(15000)
    expect(calls.filter((c) => c === PROGRESS_URL).length).toBe(asked)
    vi.useRealTimers()
  })

  it('reads one step only, from its chip', async () => {
    const { calls } = mockFetch({
      ...session('viewer'),
      [LIST_URL]: { status: 200, body: { results: [run()], next_cursor: null } },
      [DETAIL_URL]: {
        status: 200,
        body: detailBody({
          steps: [step('silver_vector', 'SUCCESS'), step('silver_documents', 'SUCCESS')],
        }),
      },
      [PROGRESS_URL]: { status: 200, body: progress(false, 400) },
      [LOGS_URL]: {
        status: 200,
        body: { events: [event('INFO', 'everything')], next_cursor: 'c1', has_more: false },
      },
      [`${LOGS_URL}&step=silver_documents`]: {
        status: 200,
        body: {
          events: [event('INFO', 'only documents', { step_key: 'silver_documents' })],
          next_cursor: 'c1',
          has_more: false,
        },
      },
    })
    renderApp('/runs')
    await userEvent.click(await screen.findByRole('button', { expanded: false }))
    await userEvent.click(await screen.findByRole('button', { name: 'Show event log' }))
    expect(await screen.findByText('everything')).toBeInTheDocument()

    const chips = screen.getByRole('group', { name: 'Step' })
    await userEvent.click(within(chips).getByRole('button', { name: 'Silver documents' }))
    expect(await screen.findByText('only documents')).toBeInTheDocument()
    expect(calls).toContain(`${LOGS_URL}&step=silver_documents`)
  })

  it('keeps adding new lines while the run is live', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const routes = {
      ...session('viewer'),
      [LIST_URL]: {
        status: 200,
        body: { results: [run({ status: 'STARTED', ended_at: null })], next_cursor: null },
      },
      [DETAIL_URL]: { status: 200, body: detailBody({ status: 'STARTED' }) },
      [PROGRESS_URL]: { status: 200, body: progress(true, 100) },
      [LOGS_URL]: {
        status: 200,
        body: { events: [event('INFO', 'first line')], next_cursor: 'c1', has_more: false },
      },
    }
    mockFetch(routes)
    renderApp('/runs')
    await userEvent.click(await screen.findByRole('button', { expanded: false }))
    await userEvent.click(await screen.findByRole('button', { name: 'Show event log' }))
    expect(await screen.findByText('first line')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull()

    routes[LOGS_URL] = {
      status: 200,
      body: {
        events: [event('INFO', 'first line'), event('INFO', 'a new line')],
        next_cursor: 'c2',
        has_more: false,
      },
    }
    await vi.advanceTimersByTimeAsync(5000)
    expect(await screen.findByText('a new line')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Follow new lines' })).toBeChecked()
    vi.useRealTimers()
  })
})
