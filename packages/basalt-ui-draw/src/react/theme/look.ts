// The look of new shapes: clean lines and a normal font, or hand-drawn. One stored setting; it changes what the
// next shape is drawn with and restyles nothing that is already on the canvas. `restyleScene` is the one action that
// gives the drawing on the canvas a look, never run on open. The roughness and the font family of each look are the
// core's (`LOOKS`), shared with the CLI's `restyle`.

import { notify, persisted } from 'basalt-ui'
import type { Persisted } from 'basalt-ui'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { LOOKS, nextVersion, restyleElements } from '../../core/index.js'
import type { DrawingElement, Look } from '../../core/index.js'
import type { Engine } from '../canvas/engine.js'
import { displayPage } from './page.js'
import { drawPalette } from './palette.js'

export type { Look }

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
 * Sets what the next shape is drawn with, from `LOOKS` (a test pins its font ids to the installed editor's); a file
 * stores its own current values, so call this after it loaded and the user's look wins.
 * `scope: 'shape'` writes only the roughness and the font: a switch of the look after load leaves the stroke colour
 * and the page background the user chose.
 */
export function applyLook(
  api: Pick<ExcalidrawImperativeAPI, 'updateScene'>,
  value: Look,
  scope: 'all' | 'shape' = 'all',
): void {
  const shape = {
    currentItemRoughness: LOOKS[value].roughness,
    currentItemFontFamily: LOOKS[value].fontFamily,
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

type SceneApi = Pick<ExcalidrawImperativeAPI, 'updateScene' | 'getSceneElementsIncludingDeleted'>

/**
 * Gives every element of the open drawing the look, as one undo step of the editor, and says so in a toast with an
 * Undo of its own. Colours stay but the editor's default stroke; a text in the other font is measured again and its
 * container grows around it (`restyleElements`). Returns the number of elements it changed, 0 when the drawing
 * already has the look. A host that draws its own button calls this.
 */
export function restyleScene(
  api: SceneApi,
  engine: Pick<Engine, 'CaptureUpdateAction'>,
  value: Look,
): number {
  const before = api.getSceneElementsIncludingDeleted()
  const result = restyleElements(before as unknown as readonly DrawingElement[], value, {
    stroke: drawPalette().stroke,
  })
  const count = result.touched.length
  if (count === 0) {
    notify('info', { message: 'The drawing already has this look' })
    return 0
  }
  api.updateScene({
    elements: result.elements as unknown as readonly ExcalidrawElement[],
    captureUpdate: engine.CaptureUpdateAction.IMMEDIATELY,
  })
  const touched = new Set(result.touched)
  const set = new Map(result.elements.filter((el) => touched.has(el.id)).map((el) => [el.id, el]))
  const was = new Map(before.filter((el) => touched.has(el.id)).map((el) => [el.id, el]))
  notify('success', {
    message: `Restyled ${count} ${count === 1 ? 'element' : 'elements'}`,
    undo: {
      revert: () => {
        // The old copies go back under a higher version, so the canvas merge keeps them; an element changed since stays.
        const now = api.getSceneElementsIncludingDeleted()
        api.updateScene({
          elements: now.map((el) => {
            const old = was.get(el.id)
            if (old === undefined || el.version !== set.get(el.id)?.version) return el
            return { ...old, ...nextVersion(el.version) }
          }),
          captureUpdate: engine.CaptureUpdateAction.IMMEDIATELY,
        })
      },
    },
  })
  return count
}
