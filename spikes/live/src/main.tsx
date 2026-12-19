// The page under test: Excalidraw with the merge the plan row describes.
//   on `changed`: fetch the file, updateScene({ elements: reconcileElements(local, remote, appState), captureUpdate: NEVER })
//   on its own change: PUT with the base revision; on 409 reconcile with the returned document and save again.
import { CaptureUpdateAction, Excalidraw, reconcileElements } from '@excalidraw/excalidraw'
import '@excalidraw/excalidraw/index.css'
import { createRoot } from 'react-dom/client'

type Api = {
  getSceneElementsIncludingDeleted: () => readonly Element[]
  getAppState: () => Record<string, unknown> & { newElement: unknown }
  updateScene: (scene: { elements: unknown; captureUpdate: unknown }) => void
}
type Element = { id: string; version: number; versionNonce: number; isDeleted: boolean }
type Doc = { elements: Element[] }

const stats = { puts: 0, conflicts: 0, remoteApplied: 0, resaves: 0 }
;(window as unknown as { __stats: typeof stats }).__stats = stats

let api: Api | undefined
let knownRev = ''
let knownSig = ''
let saving = false
let dirty = false
let applying: Promise<void> = Promise.resolve()

const signature = (elements: readonly Element[]) =>
  elements
    .map((element) => `${element.id}:${element.version}:${element.versionNonce}:${element.isDeleted}`)
    .sort()
    .join('|')

const apply = (doc: Doc, rev: string) => {
  if (!api) return
  const local = api.getSceneElementsIncludingDeleted()
  const merged = reconcileElements(
    local as never,
    doc.elements as never,
    api.getAppState() as never,
  )
  api.updateScene({ elements: merged, captureUpdate: CaptureUpdateAction.NEVER })
  knownRev = rev
  knownSig = signature(doc.elements)
  stats.remoteApplied += 1
}

const fetchFile = async () => {
  const response = await fetch('/file')
  return { doc: (await response.json()) as Doc, rev: response.headers.get('x-rev') ?? '' }
}

const onChanged = (rev: string) => {
  applying = applying.then(async () => {
    if (rev === knownRev) return
    const remote = await fetchFile()
    if (remote.rev === knownRev) return
    apply(remote.doc, remote.rev)
    // A local element that won the merge makes the scene differ from the file: save it.
    schedule()
  })
}

const save = async () => {
  if (saving) {
    dirty = true
    return
  }
  saving = true
  try {
    do {
      dirty = false
      if (!api || api.getAppState().newElement) continue
      const elements = api.getSceneElementsIncludingDeleted()
      if (signature(elements) === knownSig) continue
      stats.puts += 1
      const response = await fetch(`/file?base=${knownRev}`, {
        method: 'PUT',
        body: JSON.stringify({ elements }),
      })
      if (response.status === 409) {
        stats.conflicts += 1
        const current = (await response.json()) as { rev: string; doc: Doc }
        apply(current.doc, current.rev)
        dirty = true
        stats.resaves += 1
      } else {
        const saved = (await response.json()) as { rev: string }
        knownRev = saved.rev
        knownSig = signature(elements)
      }
    } while (dirty)
  } finally {
    saving = false
  }
}

const schedule = () => void save()

const events = new EventSource('/events')
events.addEventListener('changed', (event) => onChanged((event as MessageEvent<string>).data))

const initial = await fetchFile()
knownRev = initial.rev
knownSig = signature(initial.doc.elements)

createRoot(document.getElementById('root')!).render(
  <Excalidraw
    initialData={{ elements: initial.doc.elements as never }}
    excalidrawAPI={(value) => {
      api = value as unknown as Api
      ;(window as unknown as { __api: Api }).__api = api
    }}
    onChange={schedule}
  />,
)
