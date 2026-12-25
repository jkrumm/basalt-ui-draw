// The page `renderDrawing` (src/node/render.ts) drives: the editor's own export at the pinned engine, as
// `window.exportScene`. scripts/build-export-page.mjs bundles it into dist/export. It lives outside src because
// the node area may not import the editor.

import { exportScene, restoreElements } from '@excalidraw/excalidraw'
import type { ExportSceneData } from '@excalidraw/excalidraw/scene/export'
import type { ExportPageDoc, ExportPageOptions } from '../src/node/render.js'

declare global {
  interface Window {
    exportScene: (doc: ExportPageDoc, options: ExportPageOptions) => Promise<string>
  }
}

function base64Of(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.addEventListener('load', () => resolve(String(reader.result).split(',')[1] ?? ''))
    reader.addEventListener('error', () => reject(reader.error))
    reader.readAsDataURL(blob)
  })
}

/** SVG markup, or the base64 of a PNG. */
window.exportScene = async (doc, options) => {
  const { background } = options
  if (
    background !== undefined &&
    background !== 'transparent' &&
    !CSS.supports('color', background)
  ) {
    throw new Error(`${background} is not a CSS colour`)
  }
  const appState = doc.appState ?? {}
  // As the editor loads a file: with repairBindings a label gets its shape's angle.
  const restored = restoreElements(doc.elements as Parameters<typeof restoreElements>[0], null, {
    repairBindings: true,
  })
  const data: ExportSceneData = {
    elements: restored.filter((element) => !element.isDeleted) as ExportSceneData['elements'],
    appState: appState as NonNullable<ExportSceneData['appState']>,
    files: (doc.files ?? {}) as NonNullable<ExportSceneData['files']>,
  }
  const none =
    background === 'transparent' ||
    (background === undefined && appState['exportBackground'] === false)
  const canvasBackgroundColor: string | false | undefined = none ? false : background
  const config = {
    theme:
      options.dark || appState['exportWithDarkMode'] === true
        ? ('dark' as const)
        : ('light' as const),
    scale: options.scale,
    ...(canvasBackgroundColor === undefined ? {} : { canvasBackgroundColor }),
  }
  if (options.as === 'png') return base64Of(await exportScene({ type: 'png', data, config }))
  const svg = await exportScene({ type: 'svg', data, config })
  // outerHTML is HTML serialisation, which writes an entity XML does not define.
  return svg.outerHTML.replaceAll('&nbsp;', '&#160;')
}
