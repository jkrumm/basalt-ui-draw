// Wires an autosaver to the component that shows its drawing.

import { notify } from 'basalt-ui'
import { useEffect, useSyncExternalStore } from 'react'
import type { Autosaver, ConflictChoice, SaveApi, UseAutosave } from './use-autosave.js'

/** Runs `saver` while the component is mounted, on the editor `api` once there is one. */
export function useSaver(saver: Autosaver, api: SaveApi | null): UseAutosave {
  const state = useSyncExternalStore(saver.subscribe, saver.getState)

  useEffect(() => saver.start(), [saver])
  useEffect(() => (api === null ? undefined : saver.attach(api)), [saver, api])

  const resolve = (choice: ConflictChoice): Promise<void> =>
    saver.resolve(choice).catch((error: unknown) => {
      // a throwing merge leaves the conflict open: the dialog stays, and the toast says why
      const cause = error instanceof Error ? error.message : String(error)
      notify('error', {
        key: `draw-resolve:${saver.getId()}`,
        message: `The conflict did not resolve: ${cause}`,
      })
    })

  return {
    state,
    getState: saver.getState,
    flush: saver.flush,
    retry: saver.flush,
    resolve,
    pull: saver.pull,
  }
}
