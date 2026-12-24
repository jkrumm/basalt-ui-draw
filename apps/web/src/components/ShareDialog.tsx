/**
 * The link of one drawing: make it, copy it, publish the drawing again to the same link, or stop sharing. What is
 * published is what the server holds, so pending changes are saved first.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { notify } from 'basalt-ui'
import { QueryState } from 'basalt-ui/page'
import { Button } from 'basalt-ui/ui/button'
import { CopyButton } from 'basalt-ui/ui/copy-button'
import { Dialog, DialogContent } from 'basalt-ui/ui/dialog'
import { Input } from 'basalt-ui/ui/input'
import { Skeleton } from 'basalt-ui/ui/skeleton'
import { useDraw } from 'basalt-ui-draw/react'
import type { DrawingId } from 'basalt-ui-draw/core'
import { Link2, Link2Off, RefreshCw } from 'lucide-react'
import { publish, sharesQuery, stopSharing } from '../queries/share'
import type { Share } from '../queries/share'

export interface ShareDialogProps {
  id: DrawingId
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function ShareDialog({ id, open, onOpenChange }: ShareDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Share drawing"
        description="Anyone with the link sees a read-only copy, as it was when you published it."
        size="sm"
      >
        <ShareLink id={id} />
      </DialogContent>
    </Dialog>
  )
}

function ShareLink({ id }: { id: DrawingId }) {
  const { session } = useDraw()
  const queryClient = useQueryClient()
  const shares = useQuery(sharesQuery)
  const settled = {
    onSettled: () => queryClient.invalidateQueries({ queryKey: sharesQuery.queryKey }),
    onError: (error: Error) => void notify('error', { message: error.message }),
  }
  const publishing = useMutation({
    mutationFn: async () => {
      const open = session.documents.get(id)
      if (open !== undefined) {
        await open.flush()
        if (open.getState().kind !== 'saved')
          throw new Error('The latest changes are not saved yet.')
      }
      await publish(id)
    },
    ...settled,
  })
  const stopping = useMutation({ mutationFn: stopSharing, ...settled })
  const busy = publishing.isPending || stopping.isPending

  const controls = (list: Share[]) => {
    const share = list.find((one) => one.drawingId === id)
    if (share === undefined) {
      return (
        <Button variant="primary" disabled={busy} onClick={() => publishing.mutate()}>
          <Link2 />
          Create link
        </Button>
      )
    }
    return (
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <Input readOnly value={share.url} aria-label="Link" />
          <CopyButton value={share.url} label="Copy link" />
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="danger" disabled={busy} onClick={() => stopping.mutate(share.id)}>
            <Link2Off />
            Stop sharing
          </Button>
          <Button variant="primary" disabled={busy} onClick={() => publishing.mutate()}>
            <RefreshCw />
            Update link
          </Button>
        </div>
      </div>
    )
  }

  return (
    <QueryState
      phase={shares}
      tier="section"
      label="the link"
      skeleton={<Skeleton height={32} aria-busy="true" />}
    >
      {shares.data !== undefined && controls(shares.data)}
    </QueryState>
  )
}
