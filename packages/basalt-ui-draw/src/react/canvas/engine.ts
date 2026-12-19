// The one file that imports the editor. Every other file in src imports its types only, so a route that does
// not mount DrawCanvas requests no byte of it.

import { captureSheets } from './isolation.js'

declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH?: string | string[]
  }
}

export type Engine = typeof import('@excalidraw/excalidraw')

/** Where the host serves the editor's fonts: `scripts/copy-fonts.mjs` copies them into this directory. */
export const DEFAULT_ASSET_PATH = '/draw-assets/'

let loading: Promise<Engine> | undefined

async function load(assetPath: string): Promise<Engine> {
  // The editor reads the path when it first runs, so it is set before the first import.
  window.EXCALIDRAW_ASSET_PATH = assetPath
  return captureSheets(async () => {
    await import('@excalidraw/excalidraw/index.css')
    await import('./reset.css')
    await import('../theme/editor-theme.css') // after the editor's own sheet: it overrides the editor's variables
    await import('../phone/phone.css') // last: its sizes win over the editor's on a touch screen
    return import('@excalidraw/excalidraw')
  })
}

/**
 * The editor module, imported once: the same promise for every caller. A rejected import is not kept, so
 * the next call (Retry) tries again.
 */
export function loadEngine(assetPath: string = DEFAULT_ASSET_PATH): Promise<Engine> {
  loading ??= load(assetPath).catch((error: unknown) => {
    loading = undefined
    throw error
  })
  return loading
}

/** Forgets a failed or finished load; the next `loadEngine` imports again. */
export function resetEngine(): void {
  loading = undefined
}
