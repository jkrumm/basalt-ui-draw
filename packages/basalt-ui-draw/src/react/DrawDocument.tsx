// One drawing opened in the editor: it reads the document, shows it in DrawCanvas, saves it against its base revision
// as it changes, merges in what another writer stores while it is open and asks the user when a save finds someone
// else was first. The host composes the rest (tabs, the status line).

import type { ExcalidrawImperativeAPI, ExcalidrawProps } from '@excalidraw/excalidraw/types'
import { EmptyState } from 'basalt-ui/page'
import { Skeleton } from 'basalt-ui/ui/skeleton'
import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import type { DrawingFile, DrawingId, Rev } from '../core/index.js'
import { mergeCanvasProps } from './canvas/extensions.js'
import type { CanvasProps } from './canvas/extensions.js'
import type { DrawChromeProps } from './chrome/slots.js'
import { DrawCanvas } from './DrawCanvas.js'
import { useDraw } from './DrawProvider.js'
import { useLive } from './live/use-live.js'
import { usePhoneProps } from './phone/use-phone-props.js'
import { ConflictDialog } from './save/ConflictDialog.js'
import { useAutosave } from './save/use-autosave.js'
import type { SaveState } from './save/use-autosave.js'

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

type Load = { status: 'failed'; message: string } | { status: 'ready'; doc: DrawingFile; rev: Rev }

/** A read belongs to one `id` and attempt; a read of another is no answer yet. */
type Read = Load & { key: string }

export function DrawDocument(props: DrawDocumentProps): ReactElement {
  const { id, onStatus, canvas, chrome, className } = props
  const { workspace } = useDraw()
  const [read, setRead] = useState<Read | null>(null)
  const [attempt, setAttempt] = useState(0)
  const key = `${id}@${attempt}`

  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const { doc, rev } = await workspace.read(id)
        if (live) setRead({ key, status: 'ready', doc, rev })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (live) setRead({ key, status: 'failed', message })
      }
    })()
    return () => {
      live = false
    }
  }, [workspace, id, key])

  const load = read?.key === key ? read : null
  if (load === null) return <Skeleton height="100%" aria-busy="true" />
  if (load.status === 'failed') {
    return (
      <EmptyState
        tier="section"
        bare
        title="The drawing did not open"
        cause={load.message}
        action={{ label: 'Retry', onClick: () => setAttempt(attempt + 1) }}
      />
    )
  }
  return (
    <OpenDocument
      key={key}
      id={id}
      doc={load.doc}
      rev={load.rev}
      onStatus={onStatus}
      canvas={canvas}
      chrome={chrome}
      className={className}
    />
  )
}

interface OpenDocumentProps extends DrawDocumentProps {
  doc: DrawingFile
  rev: Rev
}

function OpenDocument(props: OpenDocumentProps): ReactElement {
  const { id, doc, rev, onStatus, canvas, chrome, className } = props
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null)
  /** The editor that has loaded `initialData`; only that one takes live changes. */
  const [initialised, setInitialised] = useState<ExcalidrawImperativeAPI | null>(null)
  const autosave = useAutosave(api, { id, initial: { doc, rev } })
  useLive(initialised === api ? api : null, { id, pull: autosave.pull })
  const { state } = autosave
  const phone = usePhoneProps(id)
  // a host that sets view mode itself (a read-only reader) keeps it, and gets no Edit button
  const ownViewMode = canvas?.viewModeEnabled !== undefined

  useEffect(() => {
    onStatus?.(state)
  }, [state, onStatus])

  return (
    <>
      <DrawCanvas
        className={className}
        // the file's own elements, appState and files: the editor restores what an older file lacks
        initialData={doc as unknown as ExcalidrawProps['initialData']}
        onApi={setApi}
        excalidrawProps={mergeCanvasProps(
          canvas ?? {},
          { onInitialize: setInitialised },
          ownViewMode ? {} : phone.canvas,
        )}
        chrome={chrome}
      >
        {ownViewMode ? null : phone.toggle}
      </DrawCanvas>
      <ConflictDialog
        open={state.kind === 'conflict'}
        onResolve={(choice) => void autosave.resolve(choice)}
      />
    </>
  )
}
