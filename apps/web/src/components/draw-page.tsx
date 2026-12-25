/**
 * The page of one drawing: one page bar (History, Move to trash), the tab strip with the save state at its end,
 * the document, the History aside beside it and the parts that sit in the editor (library, settings, image cap,
 * drop import, size label, and the Settings, Templates and Export entries). The drawing's name is the active tab
 * and nowhere else. The route loads this module lazily, so the other routes carry none of it. The route is the
 * truth of which drawing shows: `onOpen` asks it to navigate. A signed-in user also gets Share.
 */
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { notify } from 'basalt-ui'
import { Page, PageBar } from 'basalt-ui/page'
import type { PageAction } from 'basalt-ui/page'
import {
  DrawDocument,
  DrawTabs,
  ExportDialog,
  ExportMenuItem,
  RevisionPanel,
  SaveStatus,
  SettingsDialog,
  SettingsMenuItem,
  SizeLabel,
  TemplateMenu,
  displayName,
  mergeCanvasProps,
  recordOpened,
  useDraw,
  useDrawActions,
  useDrawSettings,
  useDrawingSize,
  useDropImport,
  useImageCap,
  useLibrary,
} from 'basalt-ui-draw/react'
import type { DrawingId } from 'basalt-ui-draw/core'
import type { SaveState } from 'basalt-ui-draw/react'
import { useQuery } from '@tanstack/react-query'
import { History, Share2, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { saveAsNew } from '../lib/new-drawing'
import { signedInQuery } from '../queries/share'
import { ShareDialog } from './ShareDialog'

export interface DrawPageProps {
  id: DrawingId
  /** Show `id`; `null` when the last tab closed and there is no drawing to show. */
  onOpen: (id: DrawingId | null) => void
}

interface OpenDrawingProps extends DrawPageProps {
  onStatus: (state: SaveState) => void
}

export function DrawPage({ id, onOpen }: DrawPageProps) {
  const [history, setHistory] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [save, setSave] = useState<SaveState>({ kind: 'closed' })
  const signedIn = useQuery(signedInQuery).data === true
  const { trash } = useDrawActions()
  const { session } = useDraw()
  useEffect(() => recordOpened(id), [id])
  const historyAction: PageAction = {
    id: 'history',
    label: 'History',
    icon: History,
    onClick: () => setHistory((open) => !open),
  }
  const trashAction: PageAction = {
    id: 'trash',
    label: 'Move to trash',
    icon: Trash2,
    onClick: () => void trash([id]),
  }
  const shareAction: PageAction = {
    id: 'share',
    label: 'Share',
    icon: Share2,
    onClick: () => setSharing(true),
  }
  return (
    <Page fill>
      <PageBar
        actions={
          signedIn ? [historyAction, shareAction, trashAction] : [historyAction, trashAction]
        }
      />
      <div className="flex h-full min-h-0 flex-col gap-2">
        {/* wraps, so a failed save's message and Retry do not squeeze the tabs out on a phone */}
        <div className="flex flex-wrap items-center gap-2">
          <DrawTabs className="min-w-40 flex-1" activeId={id} onActiveChange={onOpen} />
          <SaveStatus
            state={save}
            onRetry={() => void session.documents.get(id)?.flush()}
            className="shrink-0"
          />
        </div>
        {/* one editor per drawing: its hooks start over with each */}
        <OpenDrawing key={id} id={id} onOpen={onOpen} onStatus={setSave} />
      </div>
      {history && <RevisionPanel id={id} />}
      {signedIn && <ShareDialog key={id} id={id} open={sharing} onOpenChange={setSharing} />}
    </Page>
  )
}

function OpenDrawing({ id, onOpen, onStatus }: OpenDrawingProps) {
  const { workspace, session } = useDraw()
  const host = useRef<HTMLDivElement>(null)
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null)
  const [exporting, setExporting] = useState(false)
  const library = useLibrary()
  const settings = useDrawSettings()
  const cap = useImageCap(api)
  const bytes = useDrawingSize(api)

  /** A drawing made from a file or a template opens in a tab of its own. */
  async function open(doc: Parameters<typeof saveAsNew>[1], name: string): Promise<void> {
    const made = await saveAsNew(workspace, doc, name, session.documents.keys())
    if (made === undefined) return
    notify('success', { message: `Created "${displayName(made)}"` })
    onOpen(made)
  }

  useDropImport(host, { api, onImport: open })

  return (
    <>
      <div ref={host} className="min-h-0 flex-1">
        <DrawDocument
          id={id}
          onStatus={onStatus}
          className="h-full"
          canvas={mergeCanvasProps(library, settings.canvas, cap, { onInitialize: setApi })}
          chrome={{
            menuExtra: (
              <>
                <SettingsMenuItem />
                <ExportMenuItem onSelect={() => setExporting(true)} />
              </>
            ),
            topRightExtra: <TemplateMenu onPick={(doc, name) => void open(doc, name)} />,
            footerExtra: <SizeLabel bytes={bytes} />,
          }}
        />
      </div>
      <SettingsDialog />
      <ExportDialog open={exporting} onOpenChange={setExporting} api={api} name={id} />
    </>
  )
}
