import { ChartColumn } from 'lucide-react'
import { useState } from 'react'

import { useCatalogFileTypes } from '@/api/generated/catalog/catalog'
import type { FileType } from '@/api/generated/model'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'

import { MICRO } from './AssetCard'

/** Bars shown by name; the rest are one "Other" bar. */
export const SHOWN = 12

/** The bars to draw: the biggest types, then everything else as one. */
export function barsOf(
  types: readonly FileType[],
): { label: string; files: number; share: number }[] {
  const bars = types.slice(0, SHOWN).map((type) => ({
    label: type.extension === '(none)' ? 'no extension' : `.${type.extension}`,
    files: type.files,
    share: type.share,
  }))
  const rest = types.slice(SHOWN)
  if (rest.length > 0) {
    bars.push({
      label: `other (${rest.length} types)`,
      files: rest.reduce((sum, type) => sum + type.files, 0),
      share: Math.round(rest.reduce((sum, type) => sum + type.share, 0) * 100) / 100,
    })
  }
  return bars
}

function percent(share: number): string {
  // Small shares keep two decimals: one type can be most of bronze (a
  // shapefile per locality), and the rest must still read apart.
  if (share >= 10) return `${Math.round(share)}%`
  if (share >= 1) return `${share.toFixed(1)}%`
  return share > 0 && share < 0.01 ? '<0.01%' : `${share.toFixed(2)}%`
}

/**
 * "File types": what kinds of files were uploaded, as a bar chart of each
 * extension's share of bronze (docs/adr/038). Every uploaded file counts, the
 * ones GoBase cannot read too; a shapefile and its parts count once. The
 * numbers are read only when the dialog opens.
 */
export function FileTypes() {
  const [open, setOpen] = useState(false)
  const { data, isPending, isError } = useCatalogFileTypes({ query: { enabled: open } })
  const answer = data?.status === 200 ? data.data : null
  const bars = answer ? barsOf(answer.types) : []
  const widest = Math.max(...bars.map((bar) => bar.share), 1)

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <ChartColumn aria-hidden />
        File types
      </Button>
      <DialogContent className="max-w-lg">
        <DialogTitle>Uploaded files by type</DialogTitle>
        <DialogDescription>
          Every file as it was uploaded, before any conversion, including the types GoBase does not
          read. A shapefile and its parts count as one file.
        </DialogDescription>

        {isError || (data && data.status !== 200) ? (
          <p className="mt-5 text-sm text-destructive">The files could not be counted right now.</p>
        ) : isPending || !answer ? (
          <div className="mt-5 flex flex-col gap-2" aria-label="Counting files">
            {Array.from({ length: 6 }, (_, index) => (
              <Skeleton key={index} className="h-6 w-full" />
            ))}
          </div>
        ) : answer.total === 0 ? (
          <p className="mt-5 text-sm text-muted-foreground">No files have been uploaded yet.</p>
        ) : (
          <>
            <p className={`${MICRO} mt-5`}>{answer.total.toLocaleString()} files</p>
            <ul className="mt-2 flex flex-col gap-1.5" aria-label="Share of files by type">
              {bars.map((bar) => (
                <li
                  key={bar.label}
                  title={`${bar.label}: ${bar.files.toLocaleString()} files, ${bar.share}%`}
                  className="grid grid-cols-[7.5rem_1fr_4rem_3.5rem] items-center gap-3 rounded-sm px-1 py-0.5 hover:bg-accent"
                >
                  <span className="truncate font-mono text-xs text-foreground">{bar.label}</span>
                  <span className="h-3.5">
                    <span
                      data-bar={bar.label}
                      className="block h-full rounded-r-[4px] bg-primary"
                      style={{ width: `${Math.max((bar.share / widest) * 100, 0.75)}%` }}
                    />
                  </span>
                  <span className="text-right font-mono text-xs tabular-nums text-muted-foreground">
                    {bar.files.toLocaleString()}
                    <span className="sr-only"> files,</span>
                  </span>
                  <span className="text-right font-mono text-xs tabular-nums text-foreground">
                    {percent(bar.share)}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
