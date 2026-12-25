// Writes a style: to the selected elements through the API, or, with nothing selected, to what the next shape
// is drawn with.

import type { AppState, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { Engine } from '../canvas/engine.js'
import { STROKE_WIDTHS } from './state.js'
import type { StrokeStyle } from './state.js'

export interface StylePatch {
  strokeColor?: string
  backgroundColor?: string
  strokeWidth?: number
  strokeStyle?: StrokeStyle
  roughness?: number
  opacity?: number
}

/**
 * Elements are replaced by copies with a bumped `version` and `versionNonce` (`newElementWith`), which is what makes
 * the editor redraw them and a collaborator see the change; the change is one undo step.
 */
export function applyStyle(
  api: Pick<
    ExcalidrawImperativeAPI,
    'getAppState' | 'getSceneElementsIncludingDeleted' | 'updateScene'
  >,
  engine: Pick<Engine, 'newElementWith' | 'CaptureUpdateAction'>,
  patch: StylePatch,
): void {
  const selection = api.getAppState().selectedElementIds
  if (!Object.values(selection).some(Boolean)) {
    const widthKey = (Object.keys(STROKE_WIDTHS) as (keyof typeof STROKE_WIDTHS)[]).find(
      (key) => STROKE_WIDTHS[key] === patch.strokeWidth,
    )
    const next: Partial<AppState> = {
      ...(patch.strokeColor === undefined ? {} : { currentItemStrokeColor: patch.strokeColor }),
      ...(patch.backgroundColor === undefined
        ? {}
        : { currentItemBackgroundColor: patch.backgroundColor }),
      ...(widthKey === undefined ? {} : { currentItemStrokeWidthKey: widthKey }),
      ...(patch.strokeStyle === undefined ? {} : { currentItemStrokeStyle: patch.strokeStyle }),
      ...(patch.roughness === undefined ? {} : { currentItemRoughness: patch.roughness }),
      ...(patch.opacity === undefined ? {} : { currentItemOpacity: patch.opacity }),
    }
    // updateScene sets the keys it is given and leaves the rest of the state as it is
    api.updateScene({ appState: next as AppState })
    return
  }
  // the editor's own panel gives a label the stroke colour and opacity of its box or arrow
  const labelPatch: StylePatch = {
    ...(patch.strokeColor === undefined ? {} : { strokeColor: patch.strokeColor }),
    ...(patch.opacity === undefined ? {} : { opacity: patch.opacity }),
  }
  const reachesLabels = Object.keys(labelPatch).length > 0
  api.updateScene({
    elements: api.getSceneElementsIncludingDeleted().map((element) => {
      if (selection[element.id] === true) return engine.newElementWith(element, patch)
      const isLabel = element.type === 'text' && selection[element.containerId ?? ''] === true
      return isLabel && reachesLabels ? engine.newElementWith(element, labelPatch) : element
    }),
    captureUpdate: engine.CaptureUpdateAction.IMMEDIATELY,
  })
}
