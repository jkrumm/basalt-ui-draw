// The thumbnail a save leaves beside the drawing: the browser renders it right after the save, in idle time, so a
// list shows it without loading the editor (D19). A failure is silent and never delays a save.

import type { ExportSceneData } from '@excalidraw/excalidraw/scene/export'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { DrawingId, PreviewFormat, Rev, Workspace } from '../../core/index.js'
import { loadEngine } from '../canvas/engine.js'
import { isDefaultPage, storedAppState } from '../theme/page.js'
import { runExportTransforms } from '../canvas/extensions.js'
import type { ExportScene } from '../canvas/extensions.js'
import type { Engine } from '../canvas/engine.js'
import type { PreviewStore } from '../DrawProvider.js'

export type { PreviewFormat }

/** The long side of a preview in pixels. */
export const PREVIEW_SIZE = 640

/**
 * The format of a stored preview. 1 is the first: the drawing's page is painted into the image, so it is white on the
 * default page. 2 has no page fill when the drawing stores the default page, so it sits on whatever surface it is
 * shown on. A host stores the format with the image; one that has none stored is format 1.
 */
export const PREVIEW_FORMAT = 2

/** What the preview needs of the editor module. */
export type PreviewEngine = Pick<Engine, 'exportScene'>

/**
 * A PNG of the scene after the registered export transforms, light. A drawing on the default page has no page fill
 * (the card draws its own surface behind it, and the dark scheme's filter inverts the strokes as on the canvas); a
 * drawing with a page colour of its own keeps it.
 */
export async function renderPreview(
  scene: ExportScene,
  engine: PreviewEngine,
  size: number = PREVIEW_SIZE,
): Promise<Blob> {
  const { elements, appState, files } = runExportTransforms(scene)
  const visible = elements.filter((element: ExcalidrawElement) => !element.isDeleted)
  // a file may have no appState (a valid one): its page is the default
  const page = storedAppState(appState ?? {}).viewBackgroundColor
  return engine.exportScene({
    type: 'png',
    data: {
      elements: visible as ExportSceneData['elements'],
      appState: appState as NonNullable<ExportSceneData['appState']>,
      files,
    },
    // light; `false` leaves the page unpainted, otherwise the export draws appState.viewBackgroundColor
    config: {
      maxWidthOrHeight: size,
      theme: 'light',
      ...(isDefaultPage(page) && { canvasBackgroundColor: false as const }),
    },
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
    await previews.put(id, rev, await renderPreview(scene, engine), PREVIEW_FORMAT)
    return true
  } catch {
    return false
  }
}

export interface DrawStoredPreviewOptions {
  workspace: Workspace
  id: DrawingId
  previews: PreviewStore
  /** What draws it; the editor module without it, loaded only when there is something to draw. */
  engine?: () => Promise<PreviewEngine>
}

/**
 * Draws and stores the preview of a drawing no save made one of (a seeded or imported file), from its stored content.
 * Resolves whether the store holds one now, never throws.
 */
export async function drawStoredPreview(options: DrawStoredPreviewOptions): Promise<boolean> {
  const { workspace, id, previews, engine = loadEngine } = options
  try {
    const { doc, rev } = await workspace.read(id)
    if ((await previews.get(id, rev)) !== undefined) return true
    const scene = { elements: doc.elements, appState: doc.appState, files: doc.files } as never
    return await storePreview({ id, rev, scene, engine: await engine(), previews })
  } catch {
    return false
  }
}
