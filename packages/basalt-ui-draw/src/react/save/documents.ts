// The drawings of a workspace that are open or still unsaved. An entry outlives its editor until its changes are
// stored, so a drawing opened again goes on with them, the page warns before it closes and a tab can retry the save.

import type { DrawingId, Workspace } from '../../core/index.js'
import type { HeldDrawing } from '../draw-context.js'
import type { Autosaver } from './use-autosave.js'

type Documents = Map<DrawingId, HeldDrawing>

/** By workspace, not by provider: a host may mount its provider on one page only and leave that page. */
const byWorkspace = new WeakMap<Workspace, Documents>()

export function documentsOf(workspace: Workspace): Documents {
  const known = byWorkspace.get(workspace)
  if (known !== undefined) return known
  const documents: Documents = new Map()
  byWorkspace.set(workspace, documents)
  return documents
}

/** The saver of a closed drawing that is not saved: what opens the drawing again takes it, with no read. */
export function unsavedSaver(documents: Documents, id: DrawingId): Autosaver | undefined {
  const held = documents.get(id)
  if (held?.saver === undefined || held.shown || held.getState().kind === 'saved') return undefined
  return held.saver
}

/** Enters the drawing an editor shows. Call the returned function when the editor is gone: the entry goes once saved. */
export function showDocument(documents: Documents, saver: Autosaver): () => void {
  const entry: HeldDrawing = {
    flush: saver.flush,
    getState: saver.getState,
    saver,
    shown: true,
  }
  documents.set(saver.getId(), entry)
  return () => {
    entry.shown = false
    const settled = (): boolean => {
      if (saver.getState().kind !== 'saved') return false
      if (documents.get(saver.getId()) === entry) documents.delete(saver.getId())
      return true
    }
    if (settled()) return
    const stop = saver.subscribe(() => {
      if (settled()) stop()
    })
  }
}

/** The drawing moved: its entry and what its saver still writes go to the new id. */
export function moveDocument(documents: Documents, from: DrawingId, to: DrawingId): void {
  const entry = documents.get(from)
  if (entry === undefined || from === to) return
  dropDocument(documents, to) // nothing was stored at `to`, so this is a drawing that is gone
  documents.delete(from)
  documents.set(to, entry)
  entry.saver?.moveTo(to)
}

/** Forgets a drawing that takes no save any more, with its unsaved changes. */
export function dropDocument(documents: Documents, id: DrawingId): void {
  documents.get(id)?.saver?.abandon()
  documents.delete(id)
}
