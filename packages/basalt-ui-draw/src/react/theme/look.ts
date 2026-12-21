// The look of new shapes: clean lines and a normal font, or hand-drawn. One stored setting; it changes what the
// next shape is drawn with and restyles nothing that is already on the canvas.

import { persisted } from 'basalt-ui'
import type { Persisted } from 'basalt-ui'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { Engine } from '../canvas/engine.js'
import { displayPage } from './page.js'
import { drawPalette } from './palette.js'

export type Look = 'clean' | 'hand-drawn'

const isLook = (value: unknown): value is Look => value === 'clean' || value === 'hand-drawn'

/** The look of new shapes, kept on this device; `persisted.setStorage` moves it. */
export const look: Persisted<Look> = persisted<Look>('draw:look', {
  version: 1,
  initial: 'clean',
  schema: {
    '~standard': {
      validate: (value) => (isLook(value) ? { value } : { issues: [{ message: 'not a look' }] }),
    },
  },
})

/**
 * Whether a file stores its own page look. The editor saves an `appState` with every drawing, a new file has none; a
 * file with its own look keeps its colours on open, and the palette fills only a new file. A deferred source (a
 * function or a promise) is not read here, so it counts as a file with its own look: the palette never overwrites
 * a file it cannot see.
 */
export function storesLook(initialData: unknown): boolean {
  if (initialData === undefined || initialData === null) return false
  if (typeof initialData === 'function' || initialData instanceof Promise) return true
  if (typeof initialData !== 'object') return false
  const appState: unknown = 'appState' in initialData ? initialData.appState : undefined
  return typeof appState === 'object' && appState !== null && Object.keys(appState).length > 0
}

/**
 * Sets what the next shape is drawn with. Roughness and font are read from the loaded engine, never written as
 * numbers here; a file stores its own current values, so call this after it loaded and the user's look wins.
 * `scope: 'shape'` writes only the roughness and the font: a switch of the look after load leaves the stroke colour
 * and the page background the user chose.
 */
export function applyLook(
  api: Pick<ExcalidrawImperativeAPI, 'updateScene'>,
  engine: Pick<Engine, 'FONT_FAMILY'>,
  value: Look,
  scope: 'all' | 'shape' = 'all',
): void {
  const handDrawn = value === 'hand-drawn'
  const shape = {
    currentItemRoughness: handDrawn ? 1 : 0,
    currentItemFontFamily: handDrawn ? engine.FONT_FAMILY.Excalifont : engine.FONT_FAMILY.Nunito,
  }
  if (scope === 'shape') {
    api.updateScene({ appState: shape })
    return
  }
  const palette = drawPalette()
  api.updateScene({
    appState: {
      ...shape,
      currentItemStrokeColor: palette.stroke,
      // the palette holds the stored light side; the editor is handed the page it displays
      viewBackgroundColor: displayPage(palette.background),
    },
  })
}
