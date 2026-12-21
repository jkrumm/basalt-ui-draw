// The note card: what an embeddable element with `customData.noteId` draws. A title bar over a hairline and the note's
// text; the card fills the element in every state. The note's Markdown comes through basalt-ui's own part, imported on
// first use, so a drawing without cards loads none of it. Opening a note is the host's `open`, never a browser address.

import { EmptyState, Prose } from 'basalt-ui/page'
import { Alert } from 'basalt-ui/ui/alert'
import { Button, Pressable } from 'basalt-ui/ui/button'
import { Card } from 'basalt-ui/ui/card'
import { Separator } from 'basalt-ui/ui/separator'
import { Skeleton } from 'basalt-ui/ui/skeleton'
import { Tooltip } from 'basalt-ui/ui/tooltip'
import { ArrowUpRight, StickyNote } from 'lucide-react'
import { Suspense, lazy } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { cardMarkdown, noteLabel } from './notecard/body.js'
import { useNote } from './notecard/notes.js'
import type { NoteHost } from './notecard/notes.js'

export type { NoteContent, NoteHost } from './notecard/notes.js'

const Markdown = lazy(async () => ({ default: (await import('basalt-ui/content')).Markdown }))

export interface NoteCardProps {
  noteId: string
  /** Without a host the card cannot read the note: it draws a placeholder with the id. */
  host: NoteHost | undefined
}

export function NoteCard(props: NoteCardProps): ReactElement {
  const { noteId, host } = props
  if (host === undefined) return <NoHost noteId={noteId} />
  return <ReadNote noteId={noteId} host={host} />
}

function NoHost({ noteId }: { noteId: string }): ReactElement {
  return (
    <Frame noteId={noteId} title={noteLabel(noteId)} open={undefined}>
      <EmptyState
        tier="section"
        bare
        title="Note card"
        cause={`This drawing has no notes to read: ${noteId}.`}
      />
    </Frame>
  )
}

function ReadNote({ noteId, host }: { noteId: string; host: NoteHost }): ReactElement {
  const state = useNote(host, noteId)
  const open = (): void => host.open(noteId)
  const title = state.status === 'ready' ? state.note.title : noteLabel(noteId)
  return (
    <Frame noteId={noteId} title={title} open={open}>
      {state.status === 'loading' && (
        <div aria-busy="true" className="flex flex-col gap-2">
          <Skeleton className="w-2/3" />
          <Skeleton />
          <Skeleton />
        </div>
      )}
      {state.status === 'missing' && (
        <EmptyState
          tier="section"
          bare
          title="Note not found"
          cause={`No note has the id ${noteId}.`}
        />
      )}
      {state.status === 'error' && (
        <Alert tone="bad" title="The note did not load">
          {`Reading ${noteId} failed; it is tried again when this page is focused.`}
        </Alert>
      )}
      {state.status === 'ready' && <Text markdown={cardMarkdown(state.note.markdown, title)} />}
    </Frame>
  )
}

/** The title bar, the hairline and the body; `open` is absent where nothing can open the note. */
function Frame(props: {
  noteId: string
  title: string
  open: (() => void) | undefined
  children: ReactNode
}): ReactElement {
  const { noteId, title, open, children } = props
  return (
    <Card flush data-note-card={noteId}>
      <div className="flex size-full min-h-0 flex-col">
        <div className="flex items-center gap-2 px-3 py-2">
          <StickyNote className="size-icon shrink-0 text-muted-foreground" aria-hidden="true" />
          {open === undefined ? (
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{title}</span>
          ) : (
            <Pressable size="none" className="min-w-0 flex-1 text-left" onClick={open}>
              <span className="block truncate text-sm font-medium">{title}</span>
            </Pressable>
          )}
          {open !== undefined && (
            <Tooltip label="Open note">
              <Button variant="ghost" size="sm" shape="icon" aria-label="Open note" onClick={open}>
                <ArrowUpRight />
              </Button>
            </Tooltip>
          )}
        </div>
        <Separator />
        <div className="relative min-h-0 flex-1 overflow-hidden p-3">{children}</div>
      </div>
    </Card>
  )
}

function Text({ markdown }: { markdown: string }): ReactElement {
  return (
    <>
      <Suspense fallback={<Skeleton height="100%" aria-busy="true" />}>
        <Prose density="chat" measure={false}>
          <Markdown contentTrust="untrusted" images="none">
            {markdown}
          </Markdown>
        </Prose>
      </Suspense>
      <div
        aria-hidden="true"
        // oxlint-disable-next-line basalt/tw-off-law -- the fade over clipped text has no shipped part; no basalt-ui gap
        className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-linear-to-t from-card to-transparent"
      />
    </>
  )
}
