// The answer to a conflict: someone else saved this drawing while it was open here. Three buttons, nothing automatic,
// and no way to dismiss it without one: the drawing does not save until the user has chosen.

import { AlertDialog, AlertDialogContent, DialogClose } from 'basalt-ui/ui/dialog'
import { Button } from 'basalt-ui/ui/button'
import { GitMerge, Layers, Undo2 } from 'lucide-react'
import type { ReactElement } from 'react'
import type { ConflictChoice } from './use-autosave.js'

export interface ConflictDialogProps {
  open: boolean
  onResolve: (choice: ConflictChoice) => void
}

export function ConflictDialog(props: ConflictDialogProps): ReactElement {
  const { open, onResolve } = props
  return (
    <AlertDialog open={open}>
      <AlertDialogContent
        title="This drawing changed elsewhere"
        description="Someone saved it while you were editing. Merge keeps both sets of changes, Keep mine replaces theirs with your version (their version stays in the history), Take theirs drops your unsaved changes."
      >
        <div className="flex flex-wrap justify-end gap-2">
          <DialogClose render={<Button variant="secondary" onClick={() => onResolve('theirs')} />}>
            <Undo2 />
            Take theirs
          </DialogClose>
          <DialogClose render={<Button variant="secondary" onClick={() => onResolve('mine')} />}>
            <Layers />
            Keep mine
          </DialogClose>
          <DialogClose render={<Button variant="primary" onClick={() => onResolve('merge')} />}>
            <GitMerge />
            Merge
          </DialogClose>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}
