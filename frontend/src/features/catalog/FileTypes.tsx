import { ChartColumn, X } from 'lucide-react'
import { useEffect, useState } from 'react'

import { useCatalogFileTypes } from '@/api/generated/catalog/catalog'
import type { FileType } from '@/api/generated/model'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

import { MICRO } from './AssetCard'

/** What became of a file, in the order the bar draws them. */
const STATES = [
  { key: 'parsed', label: 'Parsed', swatch: 'bg-status-success' },
  { key: 'unparsed', label: 'Unparsed', swatch: 'bg-chart-4' },
  { key: 'not_cataloged', label: 'Not in the catalog', swatch: 'bg-status-failed' },
] as const

function percent(part: number, whole: number): string {
  if (whole === 0) return '0%'
  const share = (100 * part) / whole
  // Small shares keep two decimals: one type can be most of bronze (a
  // shapefile per locality), and the rest must still read apart.
  if (share >= 10 || share === 0) return `${Math.round(share)}%`
  if (share >= 1) return `${share.toFixed(1)}%`
  return share < 0.01 ? '<0.01%' : `${share.toFixed(2)}%`
}

function label(type: FileType): string {
  return type.extension === '(none)' ? 'no extension' : `.${type.extension}`
}

/**
 * "File types": a panel that slides in from the right, over the Assets page
 * and under the app header, listing every uploaded file type (docs/adr/038).
 *
 * Each type is one row: its share of all files, and a bar split into what
 * GoBase made of those files — parsed (green), unparsed (orange), not in the
 * catalog (red: skipped, failed or not run yet). Every type is listed; the
 * panel scrolls. The numbers are read only when the panel opens.
 */
export function FileTypes() {
  const [open, setOpen] = useState(false)
  const [top, setTop] = useState(0)
  const { data, isPending, isError } = useCatalogFileTypes({ query: { enabled: open } })
  const answer = data?.status === 200 ? data.data : null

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
        File types
      </Button>
      <section
        role="dialog"
        aria-label="Uploaded files by type"
        aria-hidden={!open}
        inert={!open}
        style={{ top }}
        className={cn(
          'fixed bottom-0 right-0 z-40 flex w-full max-w-xl flex-col border-l border-border bg-background',
          'transition-transform duration-300 ease-out motion-reduce:transition-none',
          open ? 'translate-x-0' : 'pointer-events-none translate-x-full',
        )}
      >
        <header className="flex items-start gap-3 border-b border-border px-6 py-4">
          <div className="flex-1">
            <h2 className="text-base font-semibold tracking-tight">Uploaded files by type</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Every file as it was uploaded, before any conversion, and what GoBase made of it. A
              shapefile and its parts count as one file.
            </p>
          </div>
          <Button variant="ghost" size="sm" onClick={() => setOpen(false)} aria-label="Close">
            <X aria-hidden />
          </Button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
          {isError || (data && data.status !== 200) ? (
            <p className="text-sm text-destructive">The files could not be counted right now.</p>
          ) : !open || isPending || !answer ? (
            <div className="flex flex-col gap-3" aria-label="Counting files">
              {Array.from({ length: 8 }, (_, index) => (
                <Skeleton key={index} className="h-10 w-full" />
              ))}
            </div>
          ) : answer.total === 0 ? (
            <p className="text-sm text-muted-foreground">No files have been uploaded yet.</p>
          ) : (
            <>
              <p className={MICRO}>{answer.total.toLocaleString()} files</p>
              <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1" aria-label="Legend">
                {STATES.map((state) => (
                  <li key={state.key} className="flex items-center gap-1.5 text-xs text-foreground">
                    <span aria-hidden className={cn('size-2.5 rounded-[2px]', state.swatch)} />
                    {state.label}{' '}
                    <span className="font-mono tabular-nums text-muted-foreground">
                      {answer[state.key].toLocaleString()} ·{' '}
                      {percent(answer[state.key], answer.total)}
                    </span>
                  </li>
                ))}
              </ul>

              <ul className="mt-4 flex flex-col" aria-label="Files by type">
                {answer.types.map((type) => (
                  <li
                    key={type.extension}
                    className="border-b border-border py-2.5 last:border-b-0 hover:bg-accent/40"
                  >
                    <div className="flex items-baseline gap-3">
                      <span className="flex-1 truncate font-mono text-sm text-foreground">
                        {label(type)}
                      </span>
                      <span className="font-mono text-xs tabular-nums text-muted-foreground">
                        {type.files.toLocaleString()} files
                      </span>
                      <span className="w-14 text-right font-mono text-xs tabular-nums text-foreground">
                        {percent(type.files, answer.total)}
                      </span>
                    </div>
                    {/* What became of this type's files: always the full width. */}
                    <div className="mt-1.5 flex h-2.5 gap-[2px] overflow-hidden rounded-[3px]">
                      {STATES.map((state) =>
                        type[state.key] > 0 ? (
                          <span
                            key={state.key}
                            data-state={state.key}
                            title={`${state.label}: ${type[state.key].toLocaleString()} of ${type.files.toLocaleString()}`}
                            className={cn('block h-full', state.swatch)}
                            style={{ width: `${(100 * type[state.key]) / type.files}%` }}
                          />
                        ) : null,
                      )}
                    </div>
                    <p className="mt-1 flex flex-wrap gap-x-3 font-mono text-[11px] tabular-nums text-muted-foreground">
                      {STATES.map((state) =>
                        type[state.key] > 0 ? (
                          <span key={state.key}>
                            {state.label.toLowerCase()} {percent(type[state.key], type.files)}
                          </span>
                        ) : null,
                      )}
                    </p>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </section>
    </>
  )
}
