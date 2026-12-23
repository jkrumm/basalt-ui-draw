import { ToastHost } from 'basalt-ui/page'
import { createMemoryWorkspace, serialiseDrawing } from '../../../src/core/index.ts'
import type { DrawingFile } from '../../../src/core/index.ts'
import { DrawDocument } from '../../../src/react/DrawDocument.tsx'
import { DrawProvider } from '../../../src/react/DrawProvider.tsx'
import fixture from './plugin-drawing.json'

// DrawDocument over a drawing as the Obsidian plugin wrote it.

const ID = 'plugin.excalidraw'
const workspace = createMemoryWorkspace()
const saved = await workspace.save(ID, fixture as unknown as DrawingFile, null)
if (!saved.ok) throw new Error('seed failed')

const storedText = async (): Promise<string> => serialiseDrawing((await workspace.read(ID)).doc)

Object.assign(window, { storedText })

const expose = (api: unknown): void => {
  Object.assign(window, { canvasApi: api })
}

// oxlint-disable-next-line import/no-default-export -- React.lazy loads a default export
export default function Plugin() {
  return (
    <DrawProvider workspace={workspace}>
      <div className="fixed inset-0">
        <DrawDocument id={ID} canvas={{ onInitialize: expose }} />
      </div>
      <ToastHost />
    </DrawProvider>
  )
}
