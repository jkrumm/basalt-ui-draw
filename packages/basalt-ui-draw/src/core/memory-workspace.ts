// A Workspace in a plain Map: the reference store the conformance suite is proven on, and a store for tests
// and demos. It keeps the serialised text, so every rev and size is the one a file store would give.

import { parseDrawing, serialiseDrawing } from './format.js'
import type { DrawingFile } from './format.js'
import { utf8 } from './utf8.js'
import { WorkspaceError, assertDrawingId, revOf, validateDrawingId } from './workspace.js'
import type {
  Change,
  DrawingEntry,
  DrawingId,
  Listing,
  RevisionEntry,
  Rev,
  SaveResult,
  Workspace,
} from './workspace.js'

export interface MemoryWorkspaceOptions {
  /** The clock in epoch milliseconds; defaults to `Date.now`. */
  now?: () => number
  /** Snapshots kept per drawing; defaults to 50. */
  historyLimit?: number
  /** Days a trashed drawing is kept; defaults to 30. */
  trashDays?: number
}

interface Version {
  text: string
  rev: Rev
  size: number
  at: number
}

interface Stored {
  current: Version
  /** Earlier contents, newest first. */
  snapshots: Version[]
}

interface Trashed extends Stored {
  id: DrawingId
  trashedAt: number
}

const DAY_MS = 86_400_000
const DEFAULT_HISTORY_LIMIT = 50

function iso(ms: number): string {
  return new Date(ms).toISOString()
}

function byCodeUnits(a: string, b: string): number {
  if (a < b) return -1
  return a > b ? 1 : 0
}

/** Every folder above `path`, nearest the root first: `a/b/c.excalidraw` gives `a`, `a/b`. */
function ancestors(path: string): string[] {
  const segments = path.split('/')
  return segments.slice(1).map((_, index) => segments.slice(0, index + 1).join('/'))
}

/** A folder is valid where a drawing inside it would be. */
function assertFolder(folder: string): void {
  if (validateDrawingId(`${folder}/x.excalidraw`) !== null) {
    throw new WorkspaceError('invalid-id', `${JSON.stringify(folder)} is not a valid folder`)
  }
}

function notFound(id: DrawingId): WorkspaceError {
  return new WorkspaceError('not-found', `no drawing ${id}`)
}

function parsed(id: DrawingId, version: Version): DrawingFile {
  const result = parseDrawing(version.text)
  if (!result.ok) throw new WorkspaceError('invalid-file', `${id} does not parse`)
  return result.doc
}

export function createMemoryWorkspace(options: MemoryWorkspaceOptions = {}): Workspace {
  const now = options.now ?? Date.now
  const historyLimit = options.historyLimit ?? DEFAULT_HISTORY_LIMIT
  const trashDays = options.trashDays ?? 30

  const drawings = new Map<DrawingId, Stored>()
  const folders = new Set<string>()
  const listeners = new Map<DrawingId, Set<(change: Change) => void>>()
  let trashed: Trashed[] = []

  const purge = (): void => {
    const cutoff = now() - trashDays * DAY_MS
    trashed = trashed.filter((entry) => entry.trashedAt > cutoff)
  }

  /** Delivered on a microtask, and only to a listener still subscribed then. */
  const notify = (change: Change): void => {
    const set = listeners.get(change.id)
    if (set === undefined) return
    for (const listener of set) {
      void Promise.resolve().then(() => (set.has(listener) ? listener(change) : undefined))
    }
  }

  const stored = (id: DrawingId): Stored => {
    assertDrawingId(id)
    purge()
    const found = drawings.get(id)
    if (found === undefined) throw notFound(id)
    return found
  }

  const entry = (id: DrawingId, version: Version, trashedAt?: number): DrawingEntry => {
    const base = { id, rev: version.rev, size: version.size, updatedAt: iso(version.at) }
    return trashedAt === undefined ? base : { ...base, trashedAt: iso(trashedAt) }
  }

  const list = async (listOptions: { folder?: string; trash?: boolean } = {}): Promise<Listing> => {
    purge()
    const folder = listOptions.folder ?? ''
    if (folder !== '') assertFolder(folder)
    const inFolder = (path: string): boolean => folder === '' || path.startsWith(`${folder}/`)

    const entries = listOptions.trash
      ? trashed.map((item) => entry(item.id, item.current, item.trashedAt))
      : Array.from(drawings, ([id, item]) => entry(id, item.current))
    const paths = entries.flatMap((item) => ancestors(item.id))
    if (!listOptions.trash) {
      for (const made of folders) paths.push(...ancestors(made), made)
    }
    return {
      folders: Array.from(new Set(paths.filter(inFolder))).toSorted(byCodeUnits),
      drawings: entries
        .filter((item) => inFolder(item.id))
        .toSorted(
          (a, b) => byCodeUnits(a.id, b.id) || byCodeUnits(b.trashedAt ?? '', a.trashedAt ?? ''),
        ),
    }
  }

  const read = async (id: DrawingId): Promise<{ doc: DrawingFile; rev: Rev }> => {
    const { current } = stored(id)
    return { doc: parsed(id, current), rev: current.rev }
  }

  const save = async (
    id: DrawingId,
    doc: DrawingFile,
    baseRev: Rev | null,
  ): Promise<SaveResult> => {
    assertDrawingId(id)
    const text = serialiseDrawing(doc)
    const rev = await revOf(text)
    // From here on nothing awaits, so the check and the write cannot interleave with another save.
    purge()
    const existing = drawings.get(id)
    if (existing === undefined && baseRev !== null) throw notFound(id)
    if (existing !== undefined && existing.current.rev !== baseRev) {
      return {
        ok: false,
        conflict: { rev: existing.current.rev, doc: parsed(id, existing.current) },
      }
    }
    if (existing?.current.rev === rev) return { ok: true, rev }

    const version: Version = { text, rev, size: utf8(text).length, at: now() }
    if (existing === undefined) drawings.set(id, { current: version, snapshots: [] })
    else {
      existing.snapshots = [existing.current, ...existing.snapshots].slice(0, historyLimit)
      existing.current = version
    }
    notify({ id, rev })
    return { ok: true, rev }
  }

  const move = async (from: DrawingId, to: DrawingId): Promise<void> => {
    assertDrawingId(to)
    const item = stored(from)
    if (from === to) return
    if (drawings.has(to)) throw new WorkspaceError('exists', `${to} already exists`)
    drawings.delete(from)
    drawings.set(to, item)
    notify({ id: from, rev: null })
    notify({ id: to, rev: item.current.rev })
  }

  const mkdir = async (folder: string): Promise<void> => {
    assertFolder(folder)
    purge()
    folders.add(folder)
  }

  const trash = async (id: DrawingId): Promise<void> => {
    const item = stored(id)
    drawings.delete(id)
    trashed.push({ ...item, id, trashedAt: now() })
    notify({ id, rev: null })
  }

  const restore = async (id: DrawingId): Promise<DrawingId> => {
    assertDrawingId(id)
    purge()
    // The newest of several trashed copies; on a tie the one trashed last.
    let newest: Trashed | undefined
    for (const item of trashed) {
      if (item.id === id && (newest === undefined || item.trashedAt >= newest.trashedAt))
        newest = item
    }
    if (newest === undefined) throw new WorkspaceError('not-found', `no trashed drawing ${id}`)
    if (drawings.has(id)) throw new WorkspaceError('exists', `${id} already exists`)
    const chosen = newest
    trashed = trashed.filter((item) => item !== chosen)
    drawings.set(id, { current: chosen.current, snapshots: chosen.snapshots })
    notify({ id, rev: chosen.current.rev })
    return id
  }

  const history = async (
    id: DrawingId,
    historyOptions: { limit?: number } = {},
  ): Promise<RevisionEntry[]> => {
    const item = stored(id)
    return [item.current, ...item.snapshots]
      .slice(0, historyOptions.limit ?? DEFAULT_HISTORY_LIMIT)
      .map((version) => ({ rev: version.rev, at: iso(version.at), size: version.size }))
  }

  const readRevision = async (id: DrawingId, rev: Rev): Promise<DrawingFile> => {
    const item = stored(id)
    const version = [item.current, ...item.snapshots].find((candidate) => candidate.rev === rev)
    if (version === undefined) throw new WorkspaceError('not-found', `${id} has no revision ${rev}`)
    return parsed(id, version)
  }

  const watch = (id: DrawingId, onChange: (change: Change) => void): (() => void) => {
    assertDrawingId(id)
    purge()
    const set = listeners.get(id) ?? new Set()
    listeners.set(id, set)
    set.add(onChange)
    return () => {
      set.delete(onChange)
      if (set.size === 0 && listeners.get(id) === set) listeners.delete(id)
    }
  }

  return { list, read, save, move, mkdir, trash, restore, history, readRevision, watch }
}
