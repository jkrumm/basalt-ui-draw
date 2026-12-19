// The one file that imports @excalidraw/excalidraw. Fonts are self-hosted: public/excalidraw/fonts.
declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH?: string
  }
}

export type EditorCss = 'layered' | 'plain'

export async function loadEditor({ css }: { css: EditorCss }) {
  window.EXCALIDRAW_ASSET_PATH = '/excalidraw/'
  if (css === 'layered') await import('./editor.layered.css')
  else await import('./editor.plain.css')
  return import('@excalidraw/excalidraw')
}
