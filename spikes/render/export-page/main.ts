// The export page R3 compares the CLI against: exportToBlob of @excalidraw/excalidraw 0.18.1, scale 1,
// no embedded scene, the padding the CLI defaults to (20). Fonts come from the static server, not a CDN.
type Scene = { elements: unknown[]; appState?: Record<string, unknown>; files?: Record<string, unknown> }
declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH: string
    exportScene: (scene: Scene) => Promise<string>
  }
}

window.EXCALIDRAW_ASSET_PATH = '/'
const { exportToBlob } = await import('@excalidraw/excalidraw')

const toBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })

const once = async (scene: Scene) => {
  const blob = await exportToBlob({
    // @ts-expect-error the fixtures are plain scene JSON; the package restores them
    elements: scene.elements,
    appState: { ...scene.appState, exportBackground: true, exportEmbedScene: false, exportScale: 1 },
    // @ts-expect-error plain scene JSON
    files: scene.files ?? {},
    mimeType: 'image/png',
    exportPadding: 20,
    getDimensions: (width: number, height: number) => ({ width, height, scale: 1 }),
  })
  return toBase64(blob)
}

// The first pass makes the package load the fonts the scene uses; the second is what is returned.
window.exportScene = async (scene) => {
  await once(scene)
  await document.fonts.ready
  return once(scene)
}
document.title = 'ready'
