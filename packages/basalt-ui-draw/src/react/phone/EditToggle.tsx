// The button of a phone between reading and editing a drawing, floating at the bottom end inside the safe area.

import { Button } from 'basalt-ui/ui/button'
import { Check, Pencil } from 'lucide-react'
import type { ReactElement } from 'react'

export interface EditToggleProps {
  editing: boolean
  onToggle: () => void
}

export function EditToggle({ editing, onToggle }: EditToggleProps): ReactElement {
  return (
    <div data-draw="edit-toggle" className="absolute z-3 w-28 p-4">
      {/* the `key` size is 56 px: above the 44 px floor with no overlay */}
      <Button size="key" variant={editing ? 'secondary' : 'primary'} onClick={onToggle}>
        {editing ? <Check /> : <Pencil />}
        {editing ? 'Done' : 'Edit'}
      </Button>
    </div>
  )
}
