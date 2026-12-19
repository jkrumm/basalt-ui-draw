// What a note card knows of its note: the host's answer, kept per host so an export (which cannot wait) reads
// what the cards on the page already fetched. The note is read at render time, never stored in the drawing: an
// agent edits the note's Markdown and the drawing's JSON separately.

import { useEffect, useState } from 'react'

/** A note as the host resolves it. */
export interface NoteContent {
  title: string
  markdown: string
  /** Where the note lives. The package does not read it: a click on the card's title calls `NoteHost.open`. */
  href: string
}

/** What a consuming app gives the note card. The package never knows where notes are kept. */
export interface NoteHost {
  /** `undefined` when no note has the id. */
  resolve(noteId: string): Promise<NoteContent | undefined>
  search(query: string): Promise<{ id: string; title: string }[]>
  open(noteId: string): void
}

export type NoteState =
  | { status: 'loading' }
  | { status: 'ready'; note: NoteContent }
  | { status: 'missing' }
  | { status: 'error' }

const known = new WeakMap<NoteHost, Map<string, NoteContent>>()

/** The note a card of this host last read, if any: what the export draws. */
export function knownNote(host: NoteHost, noteId: string): NoteContent | undefined {
  return known.get(host)?.get(noteId)
}

/** Per note: reads started, and the newest read whose answer is remembered. An older answer that arrives after a newer one is not. */
const reads = new WeakMap<NoteHost, Map<string, { started: number; applied: number }>>()

/** Asks the host and remembers the answer (a missing note is forgotten). */
export async function loadNote(host: NoteHost, noteId: string): Promise<NoteContent | undefined> {
  const counts = reads.get(host) ?? new Map<string, { started: number; applied: number }>()
  reads.set(host, counts)
  const count = counts.get(noteId) ?? { started: 0, applied: 0 }
  counts.set(noteId, count)
  const mine = (count.started += 1)
  const note = await host.resolve(noteId)
  if (mine < count.applied) return note
  count.applied = mine
  const notes = known.get(host) ?? new Map<string, NoteContent>()
  known.set(host, notes)
  if (note === undefined) notes.delete(noteId)
  else notes.set(noteId, note)
  return note
}

interface Held {
  host: NoteHost | undefined
  noteId: string
  state: NoteState
}

const resultOf = (note: NoteContent | undefined): NoteState =>
  note === undefined ? { status: 'missing' } : { status: 'ready', note }

/**
 * The note behind a card. It reads when the card mounts and again when the page regains focus, so a note
 * an agent changed in the meantime shows its new text; a failed re-read keeps the text on screen.
 */
export function useNote(host: NoteHost | undefined, noteId: string): NoteState {
  const [held, setHeld] = useState<Held>({ host, noteId, state: { status: 'loading' } })

  useEffect(() => {
    if (host === undefined) return
    let live = true
    let latest = 0 // an answer applies only if no newer read began since
    const read = (): void => {
      const mine = ++latest
      loadNote(host, noteId).then(
        (note) => {
          if (live && mine === latest) setHeld({ host, noteId, state: resultOf(note) })
        },
        () => {
          if (!live || mine !== latest) return
          setHeld((prev) =>
            prev.host === host && prev.noteId === noteId && prev.state.status === 'ready'
              ? prev
              : { host, noteId, state: { status: 'error' } },
          )
        },
      )
    }
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') read()
    }
    read()
    window.addEventListener('focus', read)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      live = false
      window.removeEventListener('focus', read)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [host, noteId])

  return held.host === host && held.noteId === noteId ? held.state : { status: 'loading' }
}
