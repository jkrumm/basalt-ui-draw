// What the editor starts with: the grid, its size and snapping to objects, kept on this device. The look of new
// shapes is the theme part's own store (`look`), which the settings dialog writes too.

import { persisted, useControl } from 'basalt-ui'
import type { Persisted, StorageLike } from 'basalt-ui'
import type { AppState, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { useEffect, useState } from 'react'
import type { CanvasProps } from '../canvas/extensions.js'
import { useDraw } from '../DrawProvider.js'

export const GRID_SIZES = [10, 20, 40] as const

export type GridSize = (typeof GRID_SIZES)[number]

export interface DrawSettings {
  grid: boolean
  gridSize: GridSize
  /** Snap a moved or drawn element to the other elements. */
  snap: boolean
}

const isSettings = (value: unknown): value is DrawSettings => {
  const settings = value as Partial<DrawSettings> | null
  return (
    typeof settings?.grid === 'boolean' &&
    typeof settings.snap === 'boolean' &&
    GRID_SIZES.includes(settings.gridSize as GridSize)
  )
}

function settingsStore(storage: StorageLike | undefined): Persisted<DrawSettings> {
  return persisted<DrawSettings>('draw:settings', {
    version: 1,
    initial: { grid: false, gridSize: 20, snap: true },
    schema: {
      '~standard': {
        validate: (value) =>
          isSettings(value) ? { value } : { issues: [{ message: 'not draw settings' }] },
      },
    },
    ...(storage !== undefined && { storage }),
  })
}

type GridState = Pick<AppState, 'gridModeEnabled' | 'gridSize' | 'objectsSnapModeEnabled'>

/** The editor's app state for the settings that differ from `before`; every one without it. */
function appStateOf(settings: DrawSettings, before?: DrawSettings): GridState {
  const state: Partial<GridState> = {
    ...(settings.grid !== before?.grid && { gridModeEnabled: settings.grid }),
    ...(settings.gridSize !== before?.gridSize && { gridSize: settings.gridSize }),
    ...(settings.snap !== before?.snap && { objectsSnapModeEnabled: settings.snap }),
  }
  // `updateScene` takes any subset; its type asks for the keys it was inferred with.
  return state as GridState
}

export interface UseDrawSettings {
  settings: DrawSettings
  update: (patch: Partial<DrawSettings>) => void
  /** The editor props for `mergeCanvasProps`. */
  canvas: CanvasProps
}

/**
 * The stored settings and the editor props that apply them: all of them once the file has loaded, then each one as
 * it changes. A drawing that stores a grid keeps it when it opens. Call it inside a `DrawProvider`.
 */
export function useDrawSettings(): UseDrawSettings {
  const { storage } = useDraw()
  const store = settingsStore(storage)
  const [settings] = useControl(store)
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null)

  useEffect(() => {
    if (api === null) return
    let applied = store.get()
    return store.subscribe(() => {
      const next = store.get()
      if (!api.isDestroyed) api.updateScene({ appState: appStateOf(next, applied) })
      applied = next
    })
  }, [api, store])

  return {
    settings,
    update: (patch) => store.set((current) => ({ ...current, ...patch })),
    canvas: {
      onInitialize: (ready) => {
        const stored = store.get()
        ready.updateScene({
          appState: {
            ...appStateOf(stored),
            gridModeEnabled: stored.grid || ready.getAppState().gridModeEnabled,
          },
        })
        setApi(ready)
      },
    },
  }
}
