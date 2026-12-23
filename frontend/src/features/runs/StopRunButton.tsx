import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import type { Run } from '@/api/generated/model'
import { getRunsDetailQueryKey, getRunsListQueryKey, useRunsStop } from '@/api/generated/runs/runs'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog'

import type { TriggerOutcome } from './TriggerRunButton'

/**
 * Admin-only stop for the run that is in progress, always behind a confirm
 * dialog (context/ui-rules.md, docs/adr/041). Dismissing the dialog stops
 * nothing.
 *
 * The server decides whether the run can still be stopped; this only names the
 * run, so the Admin sees which one they are about to end.
 */
export function StopRunButton({
  run,
  onOutcome,
}: {
  run: Run
  onOutcome: (outcome: TriggerOutcome) => void
}) {
  const [open, setOpen] = useState(false)
  const queryClient = useQueryClient()
  const stop = useRunsStop()

  const reread = () => {
    void queryClient.invalidateQueries({ queryKey: getRunsListQueryKey() })
    void queryClient.invalidateQueries({ queryKey: getRunsDetailQueryKey(run.id) })
  }

  const confirm = () => {
    stop.mutate(
      { runId: run.id },
      {
        // The HTTP client returns non-2xx rather than throwing, so every
        // outcome arrives here and is told apart by its status.
        onSuccess: (response) => {
          setOpen(false)
          if (response.status === 202) {
            onOutcome({
              tone: 'ok',
              message: `Run ${run.short_id} is stopping. Refresh to see when it has ended.`,
            })
            reread()
            return
          }
          if (response.status === 409 || response.status === 404) {
            onOutcome({ tone: 'warn', message: `Run ${run.short_id} had already ended.` })
            reread()
            return
          }
          onOutcome({
            tone: 'error',
            message:
              response.status === 503
                ? 'Dagster is unreachable, so the run was not stopped.'
                : 'Dagster refused to stop the run.',
          })
        },
        onError: () => {
          setOpen(false)
          onOutcome({ tone: 'error', message: 'The request to stop the run did not complete.' })
        },
      },
    )
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button
        variant="outline"
        size="sm"
        className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
        onClick={() => setOpen(true)}
      >
        Stop run
      </Button>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>Stop run {run.short_id}?</DialogTitle>
        <DialogDescription>
          This ends the <span className="font-mono">{run.job_name}</span> run that is in progress.
          Files it has already finished are kept. The step it is working on is cut short, and the
          next run picks up from there.
        </DialogDescription>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline" size="sm" disabled={stop.isPending}>
              Keep running
            </Button>
          </DialogClose>
          <Button size="sm" onClick={confirm} disabled={stop.isPending}>
            {stop.isPending ? 'Stopping…' : 'Stop run'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
