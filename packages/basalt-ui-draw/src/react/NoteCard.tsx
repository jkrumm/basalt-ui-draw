// The note card: what an embeddable element with `customData.noteId` draws. The note's Markdown comes through
// basalt-ui's own part, imported on first use, so a drawing without cards loads none of it.

import { EmptyState } from 'basalt-ui/page'
import { Alert } from 'basalt-ui/ui/alert'
import { Button } from 'basalt-ui/ui/button'
import { Card } from 'basalt-ui/ui/card'
import { Skeleton } from 'basalt-ui/ui/skeleton'
import { Suspense, lazy } from 'react'
import type { ReactElement } from 'react'
import { useNote } from './notecard/notes.js'
import type { NoteContent, NoteHost } from './notecard/notes.js'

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
    <Card data-note-card={noteId}>
      <EmptyState
        tier="section"
        bare
        title="Note card"
        cause={`This drawing has no notes to read: ${noteId}.`}
      />
    </Card>
  )
}

function ReadNote({ noteId, host }: { noteId: string; host: NoteHost }): ReactElement {
  const state = useNote(host, noteId)
  return (
    <Card data-note-card={noteId}>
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
      {state.status === 'ready' && <Body noteId={noteId} note={state.note} host={host} />}
    </Card>
  )
}

function Body(props: { noteId: string; note: NoteContent; host: NoteHost }): ReactElement {
  const { noteId, note, host } = props
  return (
    <div className="flex size-full min-h-0 flex-col gap-2">
      <Button variant="link" className="justify-start" onClick={() => host.open(noteId)}>
        {note.title}
      </Button>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <Suspense fallback={<Skeleton height="100%" aria-busy="true" />}>
          <Markdown contentTrust="untrusted" images="none">
            {note.markdown}
          </Markdown>
        </Suspense>
        <div
          aria-hidden="true"
          // oxlint-disable-next-line basalt/tw-off-law -- the fade over clipped text has no shipped part; no basalt-ui gap
          className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-linear-to-t from-card to-transparent"
        />
      </div>
    </div>
  )
}
