import { ChartColumn, ChevronDown, ChevronRight, X } from 'lucide-react'
import { useEffect, useState } from 'react'

import { useCatalogFileStats } from '@/api/generated/catalog/catalog'
import type {
  FileStateCounts,
  FileStats as Stats,
  FileStatsFailure,
  FileStatsRow,
} from '@/api/generated/model'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

type State = keyof FileStateCounts
type Measure = 'files' | 'bytes'
type Tab = 'categories' | 'file_types' | 'datasets' | 'failed'

/** The four states, in the order every bar draws them (docs/adr/039). */
const STATES: { key: State; label: string; swatch: string; stroke: string }[] = [
  {
    key: 'readable',
    label: 'Readable',
    swatch: 'bg-status-success',
    stroke: 'stroke-status-success',
  },
  {
    key: 'not_supported',
    label: 'Not supported yet',
    swatch: 'bg-muted-foreground',
    stroke: 'stroke-muted-foreground',
  },
  { key: 'failed', label: 'Failed', swatch: 'bg-status-failed', stroke: 'stroke-status-failed' },
  {
    key: 'waiting',
    label: 'Waiting for a run',
    swatch: 'bg-status-running',
    stroke: 'stroke-status-running',
  },
]

const CATEGORY: Record<string, string> = {
  vectors: 'Geospatial vectors',
  rasters: 'Geospatial rasters',
  documents: 'Documents',
  images: 'Images',
  audio: 'Audio',
  video: 'Video',
  tabular: 'Tabular data',
  cad: 'CAD drawings',
  other: 'Other',
}

const RUN: Record<string, string> = {
  success: 'finished',
  failure: 'failed',
  canceled: 'was cancelled',
}

const PAGE = 50

const sum = (counts: FileStateCounts) =>
  counts.readable + counts.not_supported + counts.failed + counts.waiting

function percent(part: number, whole: number): string {
  if (whole === 0 || part === 0) return '0%'
  const share = (100 * part) / whole
  if (share >= 10) return `${Math.round(share)}%`
  if (share >= 1) return `${share.toFixed(1)}%`
  return share < 0.01 ? '<0.01%' : `${share.toFixed(2)}%`
}

function size(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000
    unit += 1
  }
  const shown = value >= 100 || unit === 0 ? String(Math.round(value)) : value.toFixed(1)
  return `${shown.replace(/\.0$/, '')} ${units[unit]}`
}

const amount = (value: number, measure: Measure) =>
  measure === 'files' ? value.toLocaleString() : size(value)

function rowName(row: FileStatsRow, tab: Tab): string {
  if (tab === 'categories') return CATEGORY[row.name] ?? row.name
  if (tab === 'file_types') return row.name === '(none)' ? 'no extension' : `.${row.name}`
  return row.name
}

/** A small segmented switch: two to four choices, one chosen. */
function Switch<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex rounded-md border border-border p-0.5"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            'rounded-[5px] px-2.5 py-1 text-xs',
            value === option.value
              ? 'bg-accent font-medium text-foreground'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

/** One bar split into the four states. `scale` is its width, 0..1. */
function StateBar({
  counts,
  measure,
  scale = 1,
  focus,
  tall = false,
}: {
  counts: FileStateCounts
  measure: Measure
  scale?: number
  focus: State | null
  tall?: boolean
}) {
  const total = sum(counts)
  return (
    <div
      className={cn('flex gap-[2px]', tall ? 'h-4' : 'h-2.5')}
      style={{ width: `${100 * scale}%` }}
    >
      {STATES.map((state) =>
        counts[state.key] > 0 ? (
          <span
            key={state.key}
            data-state={state.key}
            title={`${state.label}: ${amount(counts[state.key], measure)} (${percent(counts[state.key], total)})`}
            className={cn(
              'block h-full first:rounded-l-[3px] last:rounded-r-[3px]',
              state.swatch,
              focus && focus !== state.key && 'opacity-25',
            )}
            style={{ width: `${(100 * counts[state.key]) / total}%` }}
          />
        ) : null,
      )}
    </div>
  )
}

/** A ring split into the four states, with the readable share in the middle. */
function Donut({
  counts,
  focus,
  size: px,
  measure,
}: {
  counts: FileStateCounts
  focus: State | null
  size: number
  measure: Measure
}) {
  const total = sum(counts)
  const radius = 15.9155 // a circumference of 100, so a dash length is a percent
  let start = 0
  return (
    <svg viewBox="0 0 36 36" width={px} height={px} role="img" aria-hidden className="-rotate-90">
      <circle cx="18" cy="18" r={radius} fill="none" className="stroke-border" strokeWidth="4" />
      {total > 0 &&
        STATES.map((state) => {
          const share = (100 * counts[state.key]) / total
          if (share === 0) return null
          // A 1-unit gap between slices, like the gap between bar segments.
          const gap = share >= 100 ? 0 : Math.min(1, share / 2)
          const slice = (
            <circle
              key={state.key}
              data-state={state.key}
              cx="18"
              cy="18"
              r={radius}
              fill="none"
              strokeWidth="4"
              strokeDasharray={`${share - gap} ${100 - share + gap}`}
              strokeDashoffset={-start}
              className={cn(state.stroke, focus && focus !== state.key && 'opacity-25')}
            >
              <title>{`${state.label}: ${amount(counts[state.key], measure)} (${percent(counts[state.key], total)})`}</title>
            </circle>
          )
          start += share
          return slice
        })}
    </svg>
  )
}

function Rows({
  rows,
  tab,
  measure,
  scaleMode,
  focus,
  notes,
  nested = false,
  showCategory = true,
  children,
}: {
  rows: readonly FileStatsRow[]
  tab: Tab
  measure: Measure
  scaleMode: 'count' | 'percent'
  focus: State | null
  notes: Record<string, string>
  nested?: boolean
  showCategory?: boolean
  children?: (row: FileStatsRow) => React.ReactNode
}) {
  const [open, setOpen] = useState<string | null>(null)
  const shown = focus ? rows.filter((row) => row[measure][focus] > 0) : rows
  // Categories keep the API's fixed order; other rows may re-sort by the focused state.
  const ordered =
    focus && tab !== 'categories'
      ? [...shown].sort((a, b) => b[measure][focus] - a[measure][focus])
      : shown
  const largest = Math.max(1, ...ordered.map((row) => sum(row[measure])))
  if (ordered.length === 0)
    return <p className="py-3 text-sm text-muted-foreground">Nothing here in this state.</p>
  return (
    <ul className="flex flex-col" aria-label={nested ? 'File types in this category' : 'Rows'}>
      {ordered.map((row) => {
        const counts = row[measure]
        const total = sum(counts)
        const key = `${row.name}/${row.category ?? ''}`
        const expandable = Boolean(children)
        const isOpen = open === key
        const note = tab === 'file_types' && counts.not_supported > 0 ? notes[row.name] : undefined
        return (
          <li
            key={key}
            className={cn('border-b border-border last:border-b-0', nested ? 'py-1.5' : 'py-2.5')}
          >
            <button
              type="button"
              disabled={!expandable}
              aria-expanded={expandable ? isOpen : undefined}
              onClick={() => setOpen(isOpen ? null : key)}
              className="flex w-full items-baseline gap-2 text-left disabled:cursor-default"
            >
              {expandable &&
                (isOpen ? (
                  <ChevronDown aria-hidden className="size-3.5 self-center text-muted-foreground" />
                ) : (
                  <ChevronRight
                    aria-hidden
                    className="size-3.5 self-center text-muted-foreground"
                  />
                ))}
              <span
                className={cn(
                  'flex-1 truncate text-sm text-foreground',
                  tab === 'file_types' && 'font-mono',
                )}
              >
                {rowName(row, tab)}
                {tab === 'file_types' && !nested && showCategory && row.category && (
                  <span className="ml-2 font-sans text-xs text-muted-foreground">
                    {CATEGORY[row.category]}
                  </span>
                )}
              </span>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                {amount(total, measure)}
                {measure === 'files' ? (total === 1 ? ' file' : ' files') : ''}
              </span>
              <span className="w-24 text-right font-mono text-xs tabular-nums text-foreground">
                {percent(counts.readable, total)} readable
              </span>
            </button>
            <div className="mt-1.5">
              <StateBar
                counts={counts}
                measure={measure}
                focus={focus}
                scale={scaleMode === 'count' ? total / largest : 1}
              />
            </div>
            <p className="mt-1 flex flex-wrap gap-x-3 font-mono text-[11px] tabular-nums text-muted-foreground">
              {STATES.map((state) =>
                counts[state.key] > 0 ? (
                  <span key={state.key}>
                    {state.label.toLowerCase()} {amount(counts[state.key], measure)}
                    {scaleMode === 'percent' && ` (${percent(counts[state.key], total)})`}
                  </span>
                ) : null,
              )}
            </p>
            {note && <p className="mt-1 text-xs text-muted-foreground">{note}</p>}
            {expandable && isOpen && (
              <div className="mt-2 border-l border-border pl-4">{children?.(row)}</div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function Pies({
  rows,
  tab,
  measure,
  focus,
}: {
  rows: readonly FileStatsRow[]
  tab: Tab
  measure: Measure
  focus: State | null
}) {
  return (
    <ul className="grid grid-cols-3 gap-4" aria-label="Rows">
      {rows.slice(0, 12).map((row) => {
        const counts = row[measure]
        return (
          <li
            key={`${row.name}/${row.category ?? ''}`}
            className="flex flex-col items-center gap-1.5 text-center"
          >
            <Donut counts={counts} focus={focus} size={88} measure={measure} />
            <span className="w-full truncate text-xs text-foreground">{rowName(row, tab)}</span>
            <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
              {percent(counts.readable, sum(counts))} readable · {amount(sum(counts), measure)}
            </span>
          </li>
        )
      })}
      {rows.length > 12 && (
        <li className="col-span-3 text-xs text-muted-foreground">
          The 12 largest are shown. Bars list all {rows.length}.
        </li>
      )}
    </ul>
  )
}

function Failures({ stats }: { stats: Stats }) {
  const [open, setOpen] = useState<string | null>(null)
  const [shown, setShown] = useState(PAGE)
  if (stats.failures_total === 0)
    return <p className="py-3 text-sm text-muted-foreground">No file failed in the last run.</p>
  const files: FileStatsFailure[] = open ? stats.failures.filter((f) => f.label === open) : []
  return (
    <div className="flex flex-col gap-2">
      {stats.failures_total > stats.failures.length && (
        <p className="text-xs text-muted-foreground">
          {stats.failures_total.toLocaleString()} files failed. The first{' '}
          {stats.failures.length.toLocaleString()} are listed.
        </p>
      )}
      <ul className="flex flex-col" aria-label="Failures by reason">
        {stats.failure_labels.map((group) => {
          const isOpen = open === group.label
          return (
            <li key={group.label} className="border-b border-border py-2 last:border-b-0">
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => {
                  setOpen(isOpen ? null : group.label)
                  setShown(PAGE)
                }}
                className="flex w-full items-baseline gap-2 text-left"
              >
                {isOpen ? (
                  <ChevronDown aria-hidden className="size-3.5 self-center text-muted-foreground" />
                ) : (
                  <ChevronRight
                    aria-hidden
                    className="size-3.5 self-center text-muted-foreground"
                  />
                )}
                <span className="flex-1 text-sm text-foreground">{group.label}</span>
                <span className="font-mono text-xs tabular-nums text-muted-foreground">
                  {group.files.toLocaleString()} {group.files === 1 ? 'file' : 'files'}
                </span>
              </button>
              {isOpen && (
                <ul
                  className="mt-2 flex flex-col gap-2 border-l border-border pl-4"
                  aria-label={`Files: ${group.label}`}
                >
                  {files.slice(0, shown).map((failure) => (
                    <li key={failure.path} className="text-xs">
                      <p className="break-all font-mono text-foreground">{failure.path}</p>
                      <p className="text-muted-foreground">
                        {failure.step === 'catalog' ? 'While cataloguing' : 'While reading'} ·{' '}
                        {CATEGORY[failure.category]} · {failure.dataset}
                      </p>
                      <p
                        className="line-clamp-2 font-mono text-[11px] text-muted-foreground"
                        title={failure.reason}
                      >
                        {failure.reason}
                      </p>
                    </li>
                  ))}
                  {files.length > shown && (
                    <li>
                      <Button variant="outline" size="sm" onClick={() => setShown(shown + PAGE)}>
                        Show {Math.min(PAGE, files.length - shown)} more of{' '}
                        {(files.length - shown).toLocaleString()}
                      </Button>
                    </li>
                  )}
                </ul>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** The File types tab: types under their category, categories in the API's
 * fixed order, the largest type first inside each. */
function TypesByCategory({
  stats,
  measure,
  scaleMode,
  focus,
}: {
  stats: Stats
  measure: Measure
  scaleMode: 'count' | 'percent'
  focus: State | null
}) {
  const notes = stats.notes as Record<string, string>
  const groups = stats.categories
    .map((category) => ({
      name: category.name,
      types: stats.file_types.filter(
        (type) => type.category === category.name && (!focus || type[measure][focus] > 0),
      ),
    }))
    .filter((group) => group.types.length > 0)
  if (groups.length === 0)
    return <p className="py-3 text-sm text-muted-foreground">Nothing here in this state.</p>
  return (
    <div className="flex flex-col gap-4">
      {groups.map((group) => (
        <section key={group.name} aria-label={CATEGORY[group.name] ?? group.name}>
          <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {CATEGORY[group.name] ?? group.name}
          </h3>
          <Rows
            rows={group.types}
            tab="file_types"
            measure={measure}
            scaleMode={scaleMode}
            focus={focus}
            notes={notes}
            showCategory={false}
          />
        </section>
      ))}
    </div>
  )
}

function Body({ stats }: { stats: Stats }) {
  const [measure, setMeasure] = useState<Measure>('files')
  const [tab, setTab] = useState<Tab>('categories')
  const [view, setView] = useState<'bars' | 'pies'>('bars')
  const [scaleMode, setScaleMode] = useState<'count' | 'percent'>('count')
  const [focus, setFocus] = useState<State | null>(null)

  const totals = stats.totals[measure]
  const total = sum(totals)
  const notes = stats.notes as Record<string, string>
  if (sum(stats.totals.files) === 0)
    return <p className="text-sm text-muted-foreground">No files have been uploaded yet.</p>

  const rows =
    tab === 'categories'
      ? stats.categories
      : tab === 'file_types'
        ? stats.file_types
        : stats.datasets
  const tabs: { key: Tab; label: string }[] = [
    { key: 'categories', label: 'Categories' },
    { key: 'file_types', label: 'File types' },
    { key: 'datasets', label: 'Datasets' },
    { key: 'failed', label: `Failed files (${stats.failures_total.toLocaleString()})` },
  ]

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-start gap-4">
        <div className="flex-1">
          <p className="text-lg font-semibold tracking-tight text-foreground">
            The agent can read{' '}
            <span className="font-mono tabular-nums">{percent(totals.readable, total)}</span> of
            your {measure === 'files' ? 'files' : 'data'}
          </p>
          <p className="mt-0.5 font-mono text-xs tabular-nums text-muted-foreground">
            {amount(totals.readable, measure)} of {amount(total, measure)}
            {measure === 'files' ? ' files' : ''}
          </p>
        </div>
        <Switch
          label="Count by"
          value={measure}
          onChange={setMeasure}
          options={[
            { value: 'files', label: 'Files' },
            { value: 'bytes', label: 'Size' },
          ]}
        />
      </div>

      <div>
        <StateBar counts={totals} measure={measure} focus={focus} tall />
        <ul className="mt-2 flex flex-wrap gap-x-1 gap-y-1" aria-label="Legend">
          {STATES.map((state) => (
            <li key={state.key}>
              <button
                type="button"
                aria-pressed={focus === state.key}
                onClick={() => setFocus(focus === state.key ? null : state.key)}
                className={cn(
                  'flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs text-foreground hover:bg-accent/60',
                  focus === state.key && 'bg-accent',
                )}
              >
                <span aria-hidden className={cn('size-2.5 rounded-[2px]', state.swatch)} />
                {state.label}
                <span className="font-mono tabular-nums text-muted-foreground">
                  {amount(totals[state.key], measure)} · {percent(totals[state.key], total)}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {focus && (
          <p className="mt-1 text-xs text-muted-foreground">
            Showing where files are {STATES.find((s) => s.key === focus)?.label.toLowerCase()}.{' '}
            <button type="button" className="underline" onClick={() => setFocus(null)}>
              Show all
            </button>
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-border">
        <div role="tablist" aria-label="Break down by" className="flex flex-1 gap-1">
          {tabs.map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={tab === item.key}
              onClick={() => setTab(item.key)}
              className={cn(
                '-mb-px border-b-2 px-2 py-1.5 text-sm',
                tab === item.key
                  ? 'border-primary font-medium text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'failed' ? (
        <Failures stats={stats} />
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            <Switch
              label="Chart"
              value={view}
              onChange={setView}
              options={[
                { value: 'bars', label: 'Bars' },
                { value: 'pies', label: 'Pies' },
              ]}
            />
            {view === 'bars' && (
              <Switch
                label="Bar length"
                value={scaleMode}
                onChange={setScaleMode}
                options={[
                  { value: 'count', label: 'Count' },
                  { value: 'percent', label: '%' },
                ]}
              />
            )}
          </div>
          {view === 'pies' ? (
            <Pies rows={rows} tab={tab} measure={measure} focus={focus} />
          ) : tab === 'file_types' ? (
            <TypesByCategory stats={stats} measure={measure} scaleMode={scaleMode} focus={focus} />
          ) : (
            <Rows
              rows={rows}
              tab={tab}
              measure={measure}
              scaleMode={scaleMode}
              focus={focus}
              notes={notes}
            >
              {tab === 'categories'
                ? (row) => (
                    <Rows
                      nested
                      rows={stats.file_types.filter((type) => type.category === row.name)}
                      tab="file_types"
                      measure={measure}
                      scaleMode={scaleMode}
                      focus={focus}
                      notes={notes}
                    />
                  )
                : undefined}
            </Rows>
          )}
        </div>
      )}

      <p className="border-t border-border pt-3 text-xs text-muted-foreground">
        Not counted: {stats.helper_files.files.toLocaleString()} helper files (
        {size(stats.helper_files.bytes)}). They are parts of another file, like a shapefile&apos;s
        .dbf. A .gdb folder counts as one file.
      </p>
    </div>
  )
}

/**
 * "File stats": a panel that slides in from the right, over the Assets page
 * and under the app header (docs/adr/039). It says how much of the uploaded
 * data the agent can read and why it cannot read the rest, as of the last
 * run. The numbers are made by the data platform after each run, so the
 * panel opens at once; they are read only when it opens.
 */
export function FileStats() {
  const [open, setOpen] = useState(false)
  const [top, setTop] = useState(0)
  const { data, isPending, isError } = useCatalogFileStats({ query: { enabled: open } })
  const stats = data?.status === 200 ? data.data : null

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const show = () => {
    // Under the app header, whatever its height: the page's scroll area starts there.
    setTop(document.querySelector('main')?.getBoundingClientRect().top ?? 0)
    setOpen(true)
  }

  return (
    <>
      <Button variant="outline" size="sm" onClick={show} aria-expanded={open}>
        <ChartColumn aria-hidden />
        File stats
      </Button>
      <section
        role="dialog"
        aria-label="What the agent can read"
        aria-hidden={!open}
        inert={!open}
        style={{ top }}
        className={cn(
          'fixed bottom-0 right-0 z-40 flex w-full max-w-3xl flex-col border-l border-border bg-background',
          'transition-transform duration-300 ease-out motion-reduce:transition-none',
          open ? 'translate-x-0' : 'pointer-events-none translate-x-full',
        )}
      >
        <header className="flex items-start gap-3 border-b border-border px-6 py-4">
          <div className="flex-1">
            <h2 className="text-base font-semibold tracking-tight">What the agent can read</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Every uploaded file, and whether the agent can read it.
              {stats && (
                <>
                  {' '}
                  As of{' '}
                  {new Date(stats.made_at).toLocaleString(undefined, {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}
                  {stats.run_status ? `, after a run that ${RUN[stats.run_status]}.` : '.'}
                </>
              )}
            </p>
          </div>
          <Button variant="ghost" size="sm" onClick={() => setOpen(false)} aria-label="Close">
            <X aria-hidden />
          </Button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
          {data?.status === 404 ? (
            <p className="text-sm text-muted-foreground">
              No stats yet. They are made after the next run: open Data Governance and run the
              pipeline.
            </p>
          ) : isError || (data && data.status !== 200) ? (
            <p className="text-sm text-destructive">The stats could not be loaded right now.</p>
          ) : !open || isPending || !stats ? (
            <div className="flex flex-col gap-3" aria-label="Loading stats">
              {Array.from({ length: 6 }, (_, index) => (
                <Skeleton key={index} className="h-10 w-full" />
              ))}
            </div>
          ) : (
            <Body stats={stats} />
          )}
        </div>
      </section>
    </>
  )
}
