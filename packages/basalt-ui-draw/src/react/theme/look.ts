// The look of new shapes: clean lines and a normal font, or hand-drawn. One stored setting; it changes what the
// next shape is drawn with and restyles nothing that is already on the canvas.

import { persisted } from 'basalt-ui'
import type { Persisted } from 'basalt-ui'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { Engine } from '../canvas/engine.js'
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
 * Sets what the next shape is drawn with. Roughness and font are read from the loaded engine, never written as
 * numbers here; a file stores its own current values, so call this after it loaded and the user's look wins.
 */
export function applyLook(
  api: Pick<ExcalidrawImperativeAPI, 'updateScene'>,
  engine: Pick<Engine, 'FONT_FAMILY'>,
  value: Look,
): void {
  const palette = drawPalette()
  const handDrawn = value === 'hand-drawn'
  api.updateScene({
    appState: {
      currentItemRoughness: handDrawn ? 1 : 0,
      currentItemFontFamily: handDrawn ? engine.FONT_FAMILY.Excalifont : engine.FONT_FAMILY.Nunito,
      currentItemStrokeColor: palette.stroke,
      viewBackgroundColor: palette.background,
    },
  })
}
