// Putting a note card on the canvas: a search over the host's notes, then one embeddable element at the centre of
// the viewport. The menu item is what the editor's menu (chrome's `menuExtra`) holds.

import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { StickyNote } from 'lucide-react'
import { notify, useControl } from 'basalt-ui'
import { FormField, useLocalControl } from 'basalt-ui/controls'
import { DividedItem, DividedList, EmptyState } from 'basalt-ui/page'
import { Button, Pressable } from 'basalt-ui/ui/button'
import { Dialog, DialogContent } from 'basalt-ui/ui/dialog'
import { Input } from 'basalt-ui/ui/input'
import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import { loadEngine } from '../canvas/engine.js'
import { insertNoteCard } from './embed.js'
import type { InsertEngine } from './embed.js'
import type { NoteHost } from './notes.js'

/** How long a typed query rests before the host is asked. */
const SEARCH_DELAY_MS = 150

interface Hit {
  id: string
  title: string
}

interface Found {
  query: string
  hits: Hit[]
  failed: boolean
}

function useNoteSearch(host: NoteHost, query: string, enabled: boolean) {
  const [found, setFound] = useState<Found | undefined>(undefined)
  useEffect(() => {
    if (!enabled) return
    let live = true
    const timer = setTimeout(() => {
      host.search(query).then(
        (hits) => {
          if (live) setFound({ query, hits, failed: false })
        },
        () => {
          if (live) setFound({ query, hits: [], failed: true })
        },
      )
    }, SEARCH_DELAY_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [host, query, enabled])
  const current = found?.query === query ? found : undefined
  return {
    hits: current?.hits ?? [],
    failed: current?.failed ?? false,
    pending: current === undefined,
  }
}

export interface InsertNoteDialogProps {
  host: NoteHost
  /** The editor's API; with `null` there is no canvas to insert into and a pick does nothing. */
  api: ExcalidrawImperativeAPI | null
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The editor module's functions the insert uses; the loaded editor by default. */
  engine?: InsertEngine | undefined
}

export function InsertNoteDialog(props: InsertNoteDialogProps): ReactElement {
  const { host, api, open, onOpenChange, engine } = props
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Insert a note card"
        description="Search your notes and pick one."
        size="md"
      >
        {open && (
          <Picker host={host} api={api} engine={engine} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function Picker(props: {
  host: NoteHost
  api: ExcalidrawImperativeAPI | null
  engine: InsertEngine | undefined
  onDone: () => void
}): ReactElement {
  const { host, api, engine, onDone } = props
  const control = useLocalControl('')
  const [query] = useControl(control)
  const { hits, failed, pending } = useNoteSearch(host, query.trim(), true)

  const pick = async (noteId: string): Promise<void> => {
    if (api === null) return
    try {
      insertNoteCard({ api, noteId, engine: engine ?? (await loadEngine()) })
      onDone()
    } catch (error) {
      notify('error', {
        message: `Could not insert the note card: ${error instanceof Error ? error.message : String(error)}`,
      })
    }
  }

  return (
    <div role="search" className="flex flex-col gap-2">
      <FormField label="Search notes" control={control}>
        {(bind) => <Input {...bind} type="search" autoComplete="off" placeholder="Search notes" />}
      </FormField>
      {failed && <EmptyState tier="section" bare cause="The search failed; try again." />}
      {!failed && !pending && hits.length === 0 && (
        <EmptyState
          tier="section"
          bare
          cause={query.trim() === '' ? 'There are no notes.' : `No note matches ${query.trim()}.`}
        />
      )}
      {hits.length > 0 && (
        <DividedList label="Notes" padding="compact">
          {hits.map((hit) => (
            <DividedItem key={hit.id}>
              <Pressable size="row" onClick={() => void pick(hit.id)}>
                <span className="font-medium">{hit.title}</span>
              </Pressable>
            </DividedItem>
          ))}
        </DividedList>
      )}
    </div>
  )
}

export interface InsertNoteCardMenuItemProps {
  /** Without a host there is no insert: the item draws nothing. */
  host: NoteHost | undefined
  api: ExcalidrawImperativeAPI | null
  engine?: InsertEngine | undefined
}

/** A menu entry that opens the insert dialog. */
export function InsertNoteCardMenuItem(props: InsertNoteCardMenuItemProps): ReactElement | null {
  const { host, api, engine } = props
  const [open, setOpen] = useState(false)
  if (host === undefined) return null
  return (
    <>
      <Button variant="ghost" disabled={api === null} onClick={() => setOpen(true)}>
        <StickyNote />
        Insert note card
      </Button>
      <InsertNoteDialog host={host} api={api} open={open} onOpenChange={setOpen} engine={engine} />
    </>
  )
}
