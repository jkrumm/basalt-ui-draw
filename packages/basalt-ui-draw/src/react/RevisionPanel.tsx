// The saved revisions of one drawing beside its canvas: pick one to see it and what changed since, then restore
// it. The restore is an ordinary save (restore-doc.ts), so an open canvas merges it in and the state before it is a
// revision of its own.

import { notify, useFormat } from 'basalt-ui'
import { EmptyState, PageAside } from 'basalt-ui/page'
import { Button } from 'basalt-ui/ui/button'
import { AlertDialog, AlertDialogContent, DialogClose } from 'basalt-ui/ui/dialog'
import { RevisionList } from 'basalt-ui/ui/document-list'
import { Skeleton } from 'basalt-ui/ui/skeleton'
import { Undo2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import type { DrawingFile, DrawingId, Rev, RevisionEntry } from '../core/index.js'
import { useDraw } from './DrawProvider.js'
import { diffCounts, formatCounts } from './history/diff-counts.js'
import { restoreDoc } from './history/restore-doc.js'
import { createRevisionPreviews } from './history/revision-preview.js'
import type { RevisionPreviews } from './history/revision-preview.js'
import type { PreviewEngine } from './save/preview.js'

export interface RevisionPanelProps {
  id: DrawingId
  /** What draws the previews; the editor module without it. */
  engine?: (() => Promise<PreviewEngine>) | undefined
}

/** The history of the drawing `id`, in the page's aside. */
export function RevisionPanel(props: RevisionPanelProps): ReactElement {
  const [attempt, setAttempt] = useState(0)
  return (
    <PageAside title="History">
      <History key={`${props.id}@${attempt}`} {...props} onRetry={() => setAttempt(attempt + 1)} />
    </PageAside>
  )
}

interface Loaded {
  revisions: RevisionEntry[]
  current: { doc: DrawingFile; rev: Rev }
}

type Load = { status: 'failed'; message: string } | ({ status: 'ready' } & Loaded)

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** A revision can be listed twice (the drawing went back to an earlier content): the newest stands for both. */
function unique(revisions: RevisionEntry[]): RevisionEntry[] {
  const seen = new Set<Rev>()
  return revisions.filter((entry) => {
    const first = !seen.has(entry.rev)
    seen.add(entry.rev)
    return first
  })
}

/** The list and the drawing as they are now, read again on every change of the drawing. */
function useHistory(id: DrawingId): Load | null {
  const { workspace } = useDraw()
  const [load, setLoad] = useState<Load | null>(null)

  useEffect(() => {
    let live = true
    let latest = 0
    const read = async (): Promise<void> => {
      latest += 1
      const turn = latest
      let next: Load
      try {
        const [revisions, current] = await Promise.all([workspace.history(id), workspace.read(id)])
        next = { status: 'ready', revisions: unique(revisions), current }
      } catch (error) {
        next = { status: 'failed', message: messageOf(error) }
      }
      if (live && turn === latest) setLoad(next)
    }
    const stop = workspace.watch(id, () => void read())
    void read()
    return () => {
      live = false
      stop()
    }
  }, [workspace, id])

  return load
}

function History({
  id,
  engine,
  onRetry,
}: RevisionPanelProps & { onRetry: () => void }): ReactElement {
  const load = useHistory(id)
  const [previews] = useState(() => createRevisionPreviews(engine))
  const [selected, setSelected] = useState<Rev | null>(null)
  const [asked, setAsked] = useState<RevisionEntry | null>(null)

  useEffect(() => () => previews.dispose(), [previews])

  if (load === null) return <Skeleton height={192} aria-busy="true" />
  if (load.status === 'failed') {
    return (
      <EmptyState
        tier="section"
        bare
        title="The history did not load"
        cause={load.message}
        action={{ label: 'Retry', onClick: onRetry }}
      />
    )
  }
  const { revisions, current } = load
  return (
    <div className="flex flex-col gap-3">
      <RevisionList
        label="Revisions"
        revisions={revisions.map((entry) => ({
          id: entry.rev,
          at: Date.parse(entry.at),
          author: entry.author,
          summary: entry.message,
          current: entry.rev === current.rev,
          tag: entry.rev === current.rev ? 'Current' : undefined,
        }))}
        selectedId={selected}
        onSelect={setSelected}
        onRestore={(rev) => setAsked(revisions.find((entry) => entry.rev === rev) ?? null)}
      />
      {selected !== null && (
        <Preview key={selected} id={id} rev={selected} current={current.doc} previews={previews} />
      )}
      <ConfirmRestore id={id} entry={asked} onClose={() => setAsked(null)} />
    </div>
  )
}

interface PreviewProps {
  id: DrawingId
  rev: Rev
  current: DrawingFile
  previews: RevisionPreviews
}

/** `url` is `null` while the picture is drawn; a picture that fails leaves the counts. */
type Shown =
  | { status: 'failed'; message: string }
  | { status: 'ready'; doc: DrawingFile; url: string | null; noPicture?: string }

/** The selected revision: what changed since it, and its picture. */
function Preview({ id, rev, current, previews }: PreviewProps): ReactElement {
  const { workspace } = useDraw()
  const [shown, setShown] = useState<Shown | null>(null)

  useEffect(() => {
    let live = true
    void (async () => {
      let doc: DrawingFile
      try {
        doc = await workspace.readRevision(id, rev)
      } catch (error) {
        if (live) setShown({ status: 'failed', message: messageOf(error) })
        return
      }
      if (live) setShown({ status: 'ready', doc, url: null })
      try {
        const url = await previews.get(rev, doc)
        if (live) setShown({ status: 'ready', doc, url })
      } catch (error) {
        if (live) setShown({ status: 'ready', doc, url: null, noPicture: messageOf(error) })
      }
    })()
    return () => {
      live = false
    }
  }, [workspace, id, rev, previews])

  if (shown === null) return <Skeleton height={160} aria-busy="true" />
  if (shown.status === 'failed') {
    return <EmptyState tier="section" bare title="No preview" cause={shown.message} />
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted-foreground tabular-nums">
        {formatCounts(diffCounts(shown.doc, current))}
      </p>
      {shown.noPicture !== undefined ? (
        <EmptyState tier="section" bare title="No preview" cause={shown.noPicture} />
      ) : shown.url === null ? (
        <Skeleton height={160} aria-busy="true" />
      ) : (
        <img
          src={shown.url}
          alt="The drawing at this revision"
          className="w-full rounded-ctrl border border-border"
        />
      )}
    </div>
  )
}

interface ConfirmRestoreProps {
  id: DrawingId
  /** The revision asked for; `null` when nothing is asked. */
  entry: RevisionEntry | null
  onClose: () => void
}

function ConfirmRestore({ id, entry, onClose }: ConfirmRestoreProps): ReactElement {
  const { workspace } = useDraw()
  const f = useFormat()

  const restore = async (rev: Rev): Promise<void> => {
    const key = `draw-restore:${id}`
    try {
      const [current, old] = await Promise.all([
        workspace.read(id),
        workspace.readRevision(id, rev),
      ])
      const result = await workspace.save(id, restoreDoc(current.doc, old), current.rev)
      if (result.ok) notify('success', { key, message: 'Revision restored' })
      else notify('error', { key, message: 'The drawing changed meanwhile: restore again' })
    } catch (error) {
      notify('error', { key, message: `The revision was not restored: ${messageOf(error)}` })
    }
  }

  return (
    <AlertDialog
      open={entry !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <AlertDialogContent
        title="Restore this revision?"
        description={
          entry === null
            ? undefined
            : `The drawing goes back to ${f.dateTime(Date.parse(entry.at), 'short')}. What it holds now stays in the history.`
        }
      >
        <div className="flex flex-wrap justify-end gap-2">
          <DialogClose render={<Button variant="secondary" />}>
            <X />
            Cancel
          </DialogClose>
          <DialogClose
            render={
              <Button variant="primary" onClick={() => entry !== null && void restore(entry.rev)} />
            }
          >
            <Undo2 />
            Restore
          </DialogClose>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}
