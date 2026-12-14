import { useRunsProgress } from '@/api/generated/runs/runs'
import type { RunProgress as Progress, StepProgress } from '@/api/generated/model'
import { cn } from '@/lib/utils'

import { formatDuration, formatStepKey } from './formatRun'

/** How often an unfinished run is asked again (docs/adr/040). */
export const LIVE_MS = 5000

const CLOCK = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

function percent(done: number, total: number): string {
  if (total === 0) return '100%'
  const value = (100 * done) / total
  return `${value < 10 ? value.toFixed(1) : Math.round(value)}%`
}

/**
 * The progress of an unfinished run, asked again every few seconds until it
 * ends. Shared by the opened run and its row in the list.
 */
export function useLiveProgress(runId: string) {
  return useRunsProgress(runId, {
    query: {
      refetchInterval: (query) => {
        const answer = query.state.data
        return answer?.status === 200 && answer.data.live ? LIVE_MS : false
      },
    },
  })
}

/** "38%" for a running run's row in the list, or nothing. */
export function RunPercent({ runId }: { runId: string }) {
  const progress = useLiveProgress(runId)
  const data = progress.data?.status === 200 ? progress.data.data : null
  if (!data || data.files.total === 0) return null
  return (
    <span className="font-mono text-xs tabular-nums text-status-running">
      {percent(data.files.done, data.files.total)}
    </span>
  )
}

/**
 * How far a run is: files done and left in each silver step, how fast, and
 * when it should end. The numbers are written by the data platform every few
 * seconds; this only draws them.
 */
export function RunProgress({ runId }: { runId: string }) {
  const progress = useLiveProgress(runId)
  const data = progress.data?.status === 200 ? progress.data.data : null
  if (!data) return null
  const counted = data.steps.filter((step) => step.total !== null)
  if (counted.length === 0 && !data.live) return null

  return (
    <section aria-label="Progress" className="space-y-2.5 rounded-md border border-border p-3">
      <Summary data={data} />
      {counted.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No file counts yet. They appear once a silver step starts.
        </p>
      ) : (
        <ul className="space-y-2.5">
          {counted.map((step) => (
            <StepBar key={step.step_key} step={step} />
          ))}
        </ul>
      )}
    </section>
  )
}

function Summary({ data }: { data: Progress }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
      {data.live ? (
        <span className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.06em] text-status-running">
          <span aria-hidden className="size-2 animate-pulse rounded-full bg-status-running" />
          Live
        </span>
      ) : (
        <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-muted-foreground">
          Finished
        </span>
      )}
      {data.files.total > 0 && (
        <span className="text-sm text-foreground">
          <span className="font-mono tabular-nums">{data.files.done.toLocaleString()}</span> of{' '}
          <span className="font-mono tabular-nums">{data.files.total.toLocaleString()}</span> files
          checked ({percent(data.files.done, data.files.total)})
        </span>
      )}
      <span className="text-xs text-muted-foreground">
        {data.steps_done} of {data.steps_started} started steps done
      </span>
    </div>
  )
}

function StepBar({ step }: { step: StepProgress }) {
  const total = step.total ?? 0
  const done = step.done ?? 0
  const counts = step.counts
  const finished = step.seconds_left === null && done >= total
  const parts = counts
    ? [
        `${counts.made.toLocaleString()} made`,
        counts.moved ? `${counts.moved.toLocaleString()} moved` : null,
        counts.unchanged ? `${counts.unchanged.toLocaleString()} unchanged` : null,
        counts.failed ? `${counts.failed.toLocaleString()} failed` : null,
      ].filter(Boolean)
    : []

  return (
    <li>
      <div className="flex items-baseline gap-2 text-sm">
        <span className="flex-1 truncate text-foreground" title={step.step_key}>
          {formatStepKey(step.step_key)}
        </span>
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {done.toLocaleString()} of {total.toLocaleString()} · {percent(done, total)}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={formatStepKey(step.step_key)}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        className="mt-1 h-2 overflow-hidden rounded-[2px] bg-muted-foreground/15"
      >
        <div
          className={cn('h-full', finished ? 'bg-status-success' : 'bg-status-running')}
          style={{ width: total === 0 ? '100%' : `${(100 * done) / total}%` }}
        />
      </div>
      <p className="mt-1 flex flex-wrap gap-x-3 font-mono text-[11px] tabular-nums text-muted-foreground">
        <span>{parts.join(', ')}</span>
        {!finished && <span>{(total - done).toLocaleString()} left</span>}
        {!finished && step.seconds_per_file !== null && (
          <span>{step.seconds_per_file.toFixed(1)} s/file</span>
        )}
        {!finished && step.seconds_left !== null && (
          <span>
            ~{formatDuration(step.seconds_left)} left
            {step.finish_at && ` (done ≈ ${CLOCK.format(new Date(step.finish_at))})`}
          </span>
        )}
        {finished && step.duration_seconds !== null && (
          <span>✓ in {formatDuration(step.duration_seconds)}</span>
        )}
      </p>
    </li>
  )
}
