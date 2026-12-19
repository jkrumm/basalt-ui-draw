// The state of the save in one dot and one word, announced politely. An error carries its reason and a Retry.

import { useFormat } from 'basalt-ui'
import { Button } from 'basalt-ui/ui/button'
import { Status } from 'basalt-ui/ui/status'
import { RotateCw } from 'lucide-react'
import type { ReactElement } from 'react'
import type { SaveState } from './use-autosave.js'

const TONE = {
  saved: 'good',
  saving: 'neutral',
  unsaved: 'warn',
  conflict: 'bad',
  error: 'bad',
} as const satisfies Record<SaveState['kind'], 'good' | 'neutral' | 'warn' | 'bad'>

export interface SaveStatusProps {
  state: SaveState
  /** Shown beside an error; the host passes the autosave's `retry`. */
  onRetry?: (() => void) | undefined
  className?: string | undefined
}

export function SaveStatus(props: SaveStatusProps): ReactElement {
  const { state, onRetry, className } = props
  const f = useFormat()
  return (
    <span
      data-slot="save-status"
      aria-live="polite"
      className={`inline-flex items-center gap-2 ${className ?? ''}`}
    >
      <Status tone={TONE[state.kind]}>{wordOf(state, f.time)}</Status>
      {state.kind === 'error' && onRetry !== undefined && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          <RotateCw />
          Retry
        </Button>
      )}
    </span>
  )
}

/** The word of a state; `Saved` carries the time of the save when there was one. */
export function wordOf(state: SaveState, time: (at: number) => string): string {
  switch (state.kind) {
    case 'saved':
      return state.at === undefined ? 'Saved' : `Saved ${time(state.at)}`
    case 'saving':
      return 'Saving'
    case 'unsaved':
      return 'Unsaved changes'
    case 'conflict':
      return 'Conflict'
    case 'error':
      return `Not saved: ${state.message}`
  }
}
