// The live view of an open drawing: a change another writer (an agent, a second tab) stores shows on the canvas
// without a reload. The merge itself is the autosave's `pull`, which owns the rev the editor builds on.
// docs/spikes/live.md measure L1: merging with reconcileElements lost no element, so nothing is asked.

import { notify } from 'basalt-ui'
import { useEffect } from 'react'
import { WorkspaceError } from '../../core/index.js'
import type { DrawingId, Rev } from '../../core/index.js'
import { useDraw } from '../DrawProvider.js'
import type { SaveApi, UseAutosave } from '../save/use-autosave.js'

export interface UseLiveOptions {
  id: DrawingId
  /** The `pull` of the drawing's `useAutosave`. */
  pull: UseAutosave['pull']
  /** The `getState` of the same `useAutosave`. */
  getState?: UseAutosave['getState'] | undefined
}

/**
 * Watches the drawing while the editor is open. Give it the editor's API only once the editor has loaded its
 * `initialData` (`onInitialize`): an earlier merge would be overwritten by it. A trashed or moved drawing is left
 * as it is on the canvas.
 */
export function useLive(api: SaveApi | null, options: UseLiveOptions): void {
  const { workspace } = useDraw()
  const { id, pull, getState } = options

  useEffect(() => {
    if (api === null) return undefined
    const key = `draw-live:${id}`
    const take = async (rev?: Rev): Promise<void> => {
      try {
        // a change event names no writer, so neither does the toast
        if (await pull(rev)) notify('info', { key, message: 'Another writer changed this drawing' })
      } catch (error) {
        if (error instanceof WorkspaceError && error.code === 'not-found') return
        const cause = error instanceof Error ? error.message : String(error)
        notify('error', { key, message: `The change did not show: ${cause}` })
      }
    }
    const stop = workspace.watch(id, ({ rev }) => {
      if (rev !== null) void take(rev)
    })
    // what was stored between the read that opened the drawing and this watch; a conflict that waits from before is the
    // user's to answer
    if (getState?.().kind !== 'conflict') void take()
    return stop
  }, [api, workspace, id, pull, getState])
}
