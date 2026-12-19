// The thumbnail a save leaves beside the drawing: the browser renders it right after the save, in idle time, so a
// list shows it without loading the editor (D19). A failure is silent and never delays a save.

import type { ExportSceneData } from '@excalidraw/excalidraw/scene/export'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { DrawingId, Rev } from '../../core/index.js'
import { runExportTransforms } from '../canvas/extensions.js'
import type { ExportScene } from '../canvas/extensions.js'
import type { Engine } from '../canvas/engine.js'
import type { PreviewStore } from '../DrawProvider.js'

/** The long side of a preview in pixels. */
export const PREVIEW_SIZE = 640

/** What the preview needs of the editor module. */
export type PreviewEngine = Pick<Engine, 'exportScene'>

/** A PNG of the scene after the registered export transforms: light, with the scene's own background. */
export async function renderPreview(
  scene: ExportScene,
  engine: PreviewEngine,
  size: number = PREVIEW_SIZE,
): Promise<Blob> {
  const { elements, appState, files } = runExportTransforms(scene)
  const visible = elements.filter((element: ExcalidrawElement) => !element.isDeleted)
  return engine.exportScene({
    type: 'png',
    data: {
      elements: visible as ExportSceneData['elements'],
      appState: appState as NonNullable<ExportSceneData['appState']>,
      files,
    },
    // light, and the background of appState.viewBackgroundColor: the export draws it when none is overridden
    config: { maxWidthOrHeight: size, theme: 'light' },
  })
}

export interface StorePreviewOptions {
  id: DrawingId
  rev: Rev
  scene: ExportScene
  engine: PreviewEngine
  previews: PreviewStore
}

/** Renders and stores the preview of `rev`. Resolves `false`, never throws: the next save tries again. */
export async function storePreview(options: StorePreviewOptions): Promise<boolean> {
  const { id, rev, scene, engine, previews } = options
  try {
    await previews.put(id, rev, await renderPreview(scene, engine))
    return true
  } catch {
    return false
  }
}
