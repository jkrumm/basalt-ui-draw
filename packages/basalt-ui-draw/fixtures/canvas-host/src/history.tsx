import { ToastHost } from 'basalt-ui/page'
import { applyOps, createMemoryWorkspace } from '../../../src/core/index.ts'
import type { DrawingFile } from '../../../src/core/index.ts'
import { DrawDocument } from '../../../src/react/DrawDocument.tsx'
import { DrawProvider } from '../../../src/react/DrawProvider.tsx'
import { RevisionPanel } from '../../../src/react/RevisionPanel.tsx'

// DrawDocument beside its history: the drawing was saved with 1 rectangle, then with 3.

const ID = 'history.excalidraw'
const workspace = createMemoryWorkspace()
const empty: DrawingFile = { type: 'excalidraw', version: 2, elements: [], appState: {}, files: {} }

async function addAll(rects: readonly { id: string; x: number }[], base: string | null) {
  const doc = base === null ? empty : (await workspace.read(ID)).doc
  const result = applyOps(
    doc,
    rects.map(({ id, x }) => ({
      op: 'add' as const,
      type: 'rectangle' as const,
      id,
      x,
      y: 80,
      width: 120,
      height: 90,
    })),
  )
  if (!result.ok) throw new Error('seed failed')
  // the order key the editor would otherwise add on load, with a save of its own
  const elements = result.doc.elements.map((element, i) => ({ ...element, index: `a${i}` }))
  const saved = await workspace.save(ID, { ...result.doc, elements }, base)
  if (!saved.ok) throw new Error('seed failed')
  return saved.rev
}

const first = await addAll([{ id: 'a', x: 80 }], null)
await addAll(
  [
    { id: 'b', x: 260 },
    { id: 'c', x: 440 },
  ],
  first,
)

const storedIds = async (): Promise<string[]> =>
  (await workspace.read(ID)).doc.elements.filter((e) => !e.isDeleted).map((e) => e.id)

Object.assign(window, { storedIds })

const expose = (api: unknown): void => {
  Object.assign(window, { canvasApi: api })
}

// oxlint-disable-next-line import/no-default-export -- React.lazy loads a default export
export default function History() {
  return (
    <DrawProvider workspace={workspace}>
      <div className="fixed inset-0 flex">
        <div className="min-w-0 flex-1">
          <DrawDocument id={ID} canvas={{ onInitialize: expose }} />
        </div>
        <RevisionPanel id={ID} />
      </div>
      <ToastHost />
    </DrawProvider>
  )
}
