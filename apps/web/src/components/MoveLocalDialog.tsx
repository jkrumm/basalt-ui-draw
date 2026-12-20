/**
 * Offered once after sign-in while this browser holds drawings: copy them into the account, then, when every one
 * arrived, ask whether the browser keeps its copies. Keeping them is the default.
 */
import { useMutation, useQuery } from '@tanstack/react-query'
import { notify } from 'basalt-ui'
import { Button } from 'basalt-ui/ui/button'
import { Dialog, DialogContent } from 'basalt-ui/ui/dialog'
import { Progress } from 'basalt-ui/ui/progress'
import { useDraw } from 'basalt-ui-draw/react'
import type { DrawingId } from 'basalt-ui-draw/core'
import { useState } from 'react'
import { moveLocalToAccount, neverOffer, offerAtNextSignIn, shouldOffer } from '../lib/move-local'
import { localWorkspace } from '../lib/workspace'
import { localCountQuery } from '../queries/local'
import type { SessionUser } from '../queries/session'

const drawingsWord = (count: number) => (count === 1 ? '1 drawing' : `${count} drawings`)

export function MoveLocalDialog({ user }: { user: SessionUser }) {
  const { workspace, session } = useDraw()
  const [open, setOpen] = useState(() => shouldOffer(localStorage, user))
  const [done, setDone] = useState(0)
  const count = useQuery({ ...localCountQuery, enabled: open }).data ?? 0
  const move = useMutation({
    mutationFn: () => moveLocalToAccount(localWorkspace, workspace, setDone),
    onSuccess: ({ failed }) => {
      if (failed.length === 0) neverOffer(localStorage, user)
      else offerAtNextSignIn(localStorage, user)
      session.listStale.emit()
    },
    onError: (error) => void notify('error', { message: error.message }),
  })
  const remove = useMutation({
    mutationFn: async (ids: DrawingId[]) => {
      for (const id of ids) await localWorkspace.trash(id)
    },
    onSuccess: () => setOpen(false),
    onError: (error) => void notify('error', { message: error.message }),
  })

  const later = () => {
    offerAtNextSignIn(localStorage, user)
    setOpen(false)
  }
  const never = () => {
    neverOffer(localStorage, user)
    setOpen(false)
  }
  const dismiss = () => {
    if (move.isPending || remove.isPending) return
    if (move.data === undefined) later()
    else setOpen(false)
  }

  if (!open || count === 0) return null
  const result = move.data
  if (result === undefined) {
    return (
      <Dialog open onOpenChange={dismiss}>
        <DialogContent
          title={`Move ${drawingsWord(count)} from this browser into your account?`}
          description="They are copied: this browser keeps them until you say otherwise."
          size="sm"
        >
          {move.isPending ? (
            <Progress value={done} max={count} aria-label="Drawings moved" />
          ) : (
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={never}>
                Never
              </Button>
              <Button onClick={later}>Not now</Button>
              <Button variant="primary" onClick={() => move.mutate()}>
                Move
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    )
  }
  if (result.failed.length > 0) {
    return (
      <Dialog open onOpenChange={dismiss}>
        <DialogContent
          title={`${drawingsWord(result.failed.length)} not moved`}
          description={`${result.moved.length} moved. This browser keeps every drawing; you are asked again at the next sign-in.`}
          size="sm"
        >
          <ul className="flex flex-col gap-2 text-sm">
            {result.failed.map((failure) => (
              <li key={failure.id}>
                {failure.id}: {failure.message}
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    )
  }
  return (
    <Dialog open onOpenChange={dismiss}>
      <DialogContent
        title="Remove the copies from this browser?"
        description={`${drawingsWord(result.moved.length)} now in your account.`}
        size="sm"
      >
        <div className="flex justify-end gap-2">
          <Button
            variant="danger"
            disabled={remove.isPending}
            onClick={() => remove.mutate(result.moved)}
          >
            Remove
          </Button>
          <Button variant="primary" autoFocus onClick={() => setOpen(false)}>
            Keep
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
