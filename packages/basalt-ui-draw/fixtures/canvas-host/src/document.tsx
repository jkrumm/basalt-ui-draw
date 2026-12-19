import { ToastHost } from 'basalt-ui/page'
import { applyOps, createMemoryWorkspace } from '../../../src/core/index.ts'
import type { DrawingFile } from '../../../src/core/index.ts'
import { DrawDocument } from '../../../src/react/DrawDocument.tsx'
import { DrawProvider } from '../../../src/react/DrawProvider.tsx'

// DrawDocument over a memory workspace, with a second writer the test drives from the page.

const ID = 'live.excalidraw'
const workspace = createMemoryWorkspace()
const empty: DrawingFile = { type: 'excalidraw', version: 2, elements: [], appState: {}, files: {} }
const seeded = workspace.save(ID, empty, null)

/** Adds a rectangle the way an agent does: read, apply, save against the rev it read. */
async function agentWrite(id: string, x: number): Promise<boolean> {
  await seeded
  const { doc, rev } = await workspace.read(ID)
  const result = applyOps(doc, [
    { op: 'add', type: 'rectangle', id, x, y: 40, width: 80, height: 60 },
  ])
  if (!result.ok) return false
  return (await workspace.save(ID, result.doc, rev)).ok
}

const storedIds = async (): Promise<string[]> =>
  (await workspace.read(ID)).doc.elements.filter((e) => !e.isDeleted).map((e) => e.id)

Object.assign(window, { agentWrite, storedIds })
await seeded

const expose = (api: unknown): void => {
  Object.assign(window, { canvasApi: api })
}

// oxlint-disable-next-line import/no-default-export -- React.lazy loads a default export
export default function Document() {
  return (
    <DrawProvider workspace={workspace}>
      <div className="fixed inset-0">
        <DrawDocument id={ID} canvas={{ onInitialize: expose }} />
      </div>
      <ToastHost />
    </DrawProvider>
  )
}
