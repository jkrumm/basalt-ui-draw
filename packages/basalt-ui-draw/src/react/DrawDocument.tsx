// One drawing opened in the editor: it reads the document, shows it in DrawCanvas, saves it against its base revision
// as it changes, merges in what another writer stores while it is open and asks the user when a save finds someone
// else was first. The host composes the rest (tabs, the status line).

import type { ExcalidrawImperativeAPI, ExcalidrawProps } from '@excalidraw/excalidraw/types'
import { EmptyState } from 'basalt-ui/page'
import { Skeleton } from 'basalt-ui/ui/skeleton'
import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import { WorkspaceError } from '../core/index.js'
import type { DrawingFile, DrawingId, Rev } from '../core/index.js'
import { mergeCanvasProps } from './canvas/extensions.js'
import type { CanvasProps } from './canvas/extensions.js'
import type { DrawChromeProps } from './chrome/slots.js'
import { DrawCanvas } from './DrawCanvas.js'
import { subscribeDrawEvents } from './actions.js'
import { useDraw } from './DrawProvider.js'
import { useLive } from './live/use-live.js'
import { usePhoneProps } from './phone/use-phone-props.js'
import { ConflictDialog } from './save/ConflictDialog.js'
import { showDocument, unsavedSaver } from './save/documents.js'
import { createAutosaver } from './save/use-autosave.js'
import type { Autosaver, SaveState } from './save/use-autosave.js'
import { useSaver } from './save/use-saver.js'

export interface DrawDocumentProps {
  id: DrawingId
  /** Called with each state of the save: `SaveStatus` draws it. */
  onStatus?: ((state: SaveState) => void) | undefined
  /** More props for the editor, combined with the save's own by `mergeCanvasProps`. */
  canvas?: CanvasProps | undefined
  /** The basalt chrome and its three slots, as `DrawCanvas` takes them. Absent: the editor's own. */
  chrome?: DrawChromeProps | undefined
  className?: string | undefined
}

type Load =
  | { status: 'failed'; message: string; missing: boolean }
  | { status: 'ready'; doc: DrawingFile; rev: Rev }
  /** Closed before it was saved: its saver goes on, and `doc` is the scene that saver holds. */
  | { status: 'ready'; doc: DrawingFile; unsaved: Autosaver }

/** One object, so a host that stores the state does not render again for the same answer. */
const CLOSED: SaveState = { kind: 'closed' }

/** The room basalt's toolbar takes at the top of the canvas; `ui` measures only the editor's own parts. */
const CHROME_TOP = 80

/** Shows every element of the drawing that opened: zooms out as far as it takes, never past 100 %. */
function showAll(api: ExcalidrawImperativeAPI, chrome: boolean): void {
  const target = api.getSceneElements()
  if (target.length === 0) return
  api.setViewport({
    target,
    fit: 'scale-down',
    animation: false,
    offsets: { ui: true, ...(chrome && { top: CHROME_TOP }) },
  })
}

/** A read belongs to one `id` and attempt; a read of another is no answer yet. */
type Read = Load & { key: string }

export function DrawDocument(props: DrawDocumentProps): ReactElement {
  const { id, onStatus, canvas, chrome, className } = props
  const { workspace, session } = useDraw()
  const { documents } = session
  const [read, setRead] = useState<Read | null>(null)
  const [attempt, setAttempt] = useState(0)
  const key = `${id}@${attempt}`

  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const unsaved = unsavedSaver(documents, id)
        if (unsaved !== undefined) {
          const doc = await unsaved.unsavedDoc()
          if (live) setRead({ key, status: 'ready', doc, unsaved })
          return
        }
        const { doc, rev } = await workspace.read(id)
        if (live) setRead({ key, status: 'ready', doc, rev })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const missing = error instanceof WorkspaceError && error.code === 'not-found'
        if (live) setRead({ key, status: 'failed', message, missing })
      }
    })()
    return () => {
      live = false
    }
  }, [workspace, documents, id, key])

  const load = read?.key === key ? read : null
  const failed = load?.status === 'failed'

  // a drawing that did not open because it was in the trash opens once it is restored
  useEffect(() => {
    if (!failed) return
    return subscribeDrawEvents((event) => {
      if (event.type === 'restored' && event.id === id) setAttempt((n) => n + 1)
    })
  }, [failed, id])

  // a drawing that is not open has no save state to show
  const open = load?.status === 'ready'
  useEffect(() => {
    if (!open) onStatus?.(CLOSED)
  }, [open, onStatus])

  if (load === null) return <Skeleton height="100%" aria-busy="true" />
  if (load.status === 'failed') {
    return (
      <EmptyState
        tier="section"
        bare
        title="The drawing did not open"
        cause={load.message}
        // asking again cannot find a drawing that is not there
        {...(!load.missing && {
          action: { label: 'Retry', onClick: () => setAttempt(attempt + 1) },
        })}
      />
    )
  }
  return (
    <OpenDocument
      key={key}
      id={id}
      load={load}
      onStatus={onStatus}
      canvas={canvas}
      chrome={chrome}
      className={className}
    />
  )
}

interface OpenDocumentProps extends DrawDocumentProps {
  load: Extract<Load, { status: 'ready' }>
}

function OpenDocument(props: OpenDocumentProps): ReactElement {
  const { id, load, onStatus, canvas, chrome, className } = props
  const { workspace, previews, session } = useDraw()
  const { documents } = session
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null)
  /** The editor that has loaded `initialData`; only that one takes live changes. */
  const [initialised, setInitialised] = useState<ExcalidrawImperativeAPI | null>(null)
  const [saver] = useState(() =>
    'unsaved' in load ? load.unsaved : createAutosaver({ workspace, previews, id, initial: load }),
  )
  const loaded = initialised === api ? api : null
  // the editor is empty until it has loaded, so a saver that holds unsaved changes takes it only then
  const editor = 'unsaved' in load ? loaded : api
  const autosave = useSaver(saver, editor)
  const { state, getState } = autosave
  useLive(loaded, { id, pull: autosave.pull, getState })
  const phone = usePhoneProps(id)
  // a host that sets view mode itself (a read-only reader) keeps it, and gets no Edit button
  const ownViewMode = canvas?.viewModeEnabled !== undefined

  useEffect(() => {
    onStatus?.(state)
  }, [state, onStatus])

  // after `useSaver`, whose clean-up starts the last save: the entry stays until that save landed
  useEffect(() => showDocument(documents, saver), [documents, saver])

  return (
    <>
      <DrawCanvas
        className={className}
        // the file's own elements, appState and files: the editor restores what an older file lacks
        initialData={load.doc as unknown as ExcalidrawProps['initialData']}
        onApi={(next) => {
          // at once, not with the effects: a save in between would read the emptied editor
          if (next === null) saver.detach()
          setApi(next)
        }}
        excalidrawProps={mergeCanvasProps(
          // first, so a host that sets its own view in `onInitialize` wins
          { onInitialize: (editor) => showAll(editor, chrome !== undefined) },
          canvas ?? {},
          { onInitialize: setInitialised },
          ownViewMode ? {} : phone.canvas,
        )}
        chrome={chrome}
      >
        {ownViewMode ? null : phone.toggle}
      </DrawCanvas>
      <ConflictDialog
        // an answer needs the editor
        open={state.kind === 'conflict' && editor !== null}
        onResolve={(choice) => void autosave.resolve(choice)}
      />
    </>
  )
}
