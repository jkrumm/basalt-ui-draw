// The trash: what was removed, when, and the days it is still kept. A drawing comes back with Restore; there is
// no delete-for-good here, the store purges a drawing 30 days after it was removed.

import { useFormat } from 'basalt-ui'
import { DividedItem, DividedList, EmptyState } from 'basalt-ui/page'
import { Button } from 'basalt-ui/ui/button'
import { Undo2 } from 'lucide-react'
import type { ReactElement } from 'react'
import type { Listing } from '../core/index.js'
import { useDrawActions, useDrawList } from './actions.js'

/** Days a removed drawing is kept by default: the stores' own retention (D7). */
export const TRASH_DAYS = 30

const DAY_MS = 24 * 60 * 60 * 1000

/** `days` (default `TRASH_DAYS`) less the whole days since removal; never below 0. */
export function daysLeft(trashedAt: string, now: number, days: number = TRASH_DAYS): number {
  const gone = Math.floor((now - Date.parse(trashedAt)) / DAY_MS)
  return Math.max(0, days - Math.max(0, gone))
}

/**
 * The newest removal of each drawing that is not live again: `restore` brings back the newest copy and
 * refuses an id a live drawing holds, so an older copy of either would be a row that cannot be restored.
 */
function restorable(trash: Listing, live: Listing): Listing['drawings'] {
  const taken = new Set(live.drawings.map((entry) => entry.id))
  // The listing is by id, newest removal first: the first of an id is the copy that comes back.
  return trash.drawings.filter((entry) => {
    if (taken.has(entry.id)) return false
    taken.add(entry.id)
    return true
  })
}

export interface TrashViewProps {
  /** The retention of the host's store (`trashDays` of a workspace); the stores' default of 30 without it. */
  days?: number | undefined
}

export function TrashView(props: TrashViewProps = {}): ReactElement | null {
  const { days = TRASH_DAYS } = props
  const trash = useDrawList({ trash: true })
  const live = useDrawList()
  const actions = useDrawActions()
  const f = useFormat()

  if (trash.listing === null || live.listing === null) {
    if (trash.error === null && live.error === null) return null
    return (
      <EmptyState
        tier="section"
        bare
        cause="The trash could not be read; it is asked again soon."
      />
    )
  }
  const entries = restorable(trash.listing, live.listing)
  const now = trash.readAt
  if (entries.length === 0) {
    return (
      <EmptyState
        tier="section"
        bare
        title="Trash is empty"
        cause={`A drawing you remove stays here for ${days} ${days === 1 ? 'day' : 'days'}.`}
      />
    )
  }
  return (
    <DividedList label="Trash" padding="compact">
      {entries.map((entry) => {
        const left = daysLeft(entry.trashedAt ?? '', now, days)
        return (
          <DividedItem key={entry.id} className="flex items-center gap-4">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="truncate font-medium">{entry.id.replace(/\.excalidraw$/, '')}</span>
              <span className="text-muted-foreground">
                Removed{' '}
                {entry.trashedAt === undefined ? '' : f.relative(Date.parse(entry.trashedAt), now)}
                {' · '}
                {left} {left === 1 ? 'day' : 'days'} left
              </span>
            </div>
            <Button variant="secondary" size="sm" onClick={() => void actions.restore([entry.id])}>
              <Undo2 />
              Restore
            </Button>
          </DividedItem>
        )
      })}
    </DividedList>
  )
}
