// A Workspace in the browser's IndexedDB: the store of the public instance's anonymous mode. It keeps the
// Workspace contract exactly (conformance.ts), so the app has one save, conflict and history path.
//
// Five object stores in one database: `meta` (what a listing needs), `texts` (the canonical serialised text,
// read only by id), `revisions` (earlier contents), `trash` and `folders`. A save is one `readwrite`
// transaction after the digest is computed; an IndexedDB transaction commits as soon as no request is
// pending, so nothing but IndexedDB requests is awaited inside one.

import { parseDrawing, serialiseDrawing } from '../core/format.js'
import type { DrawingFile } from '../core/format.js'
import { utf8 } from '../core/utf8.js'
import { WorkspaceError, assertDrawingId, revOf, validateDrawingId } from '../core/workspace.js'
import type {
  Change,
  DrawingEntry,
  DrawingId,
  Listing,
  Rev,
  RevisionEntry,
  SaveResult,
  Workspace,
} from '../core/workspace.js'

export interface IdbWorkspaceOptions {
  /** The database name, and the name of the channel that carries changes between tabs. */
  name?: string
  /** The clock in epoch milliseconds; defaults to `Date.now`. */
  now?: () => number
  /** Snapshots kept per drawing; defaults to 50. */
  historyLimit?: number
  /** Days a trashed drawing is kept; defaults to 30. */
  trashDays?: number
  /** The IndexedDB factory; defaults to the global one. */
  indexedDB?: IDBFactory
  /** The channel class; defaults to the global one. Without either, changes reach this store's own watchers only. */
  BroadcastChannel?: typeof BroadcastChannel
}

export interface IdbWorkspace extends Workspace {
  /** Closes the channel and the database. */
  close(): void
}

interface MetaRow {
  id: DrawingId
  rev: Rev
  size: number
  updatedAt: string
}

interface RevisionRow {
  id: DrawingId
  rev: Rev
  at: string
  size: number
  text: string
}

interface TrashRow extends MetaRow {
  trashedAt: string
  text: string
  /** The earlier contents, so a restore brings the history back. */
  revisions: RevisionRow[]
}

const META = 'meta'
const TEXTS = 'texts'
const REVISIONS = 'revisions'
const TRASH = 'trash'
const FOLDERS = 'folders'
const BY_AT = 'by-at'

const DAY_MS = 86_400_000
const DEFAULT_HISTORY_LIMIT = 50
/** Above every character an id or a hex rev holds, so a range over `[id, ...]` covers one id. */
const HIGH = '\uffff'

function iso(ms: number): string {
  return new Date(ms).toISOString()
}

function byCodeUnits(a: string, b: string): number {
  if (a < b) return -1
  return a > b ? 1 : 0
}

function ancestors(path: string): string[] {
  const segments = path.split('/')
  return segments.slice(1).map((_, index) => segments.slice(0, index + 1).join('/'))
}

function assertFolder(folder: string): void {
  if (validateDrawingId(`${folder}/x.excalidraw`) !== null) {
    throw new WorkspaceError('invalid-id', `${JSON.stringify(folder)} is not a valid folder`)
  }
}

const notFound = (id: DrawingId): WorkspaceError =>
  new WorkspaceError('not-found', `no drawing ${id}`)

function parsed(id: DrawingId, text: string | undefined): DrawingFile {
  const result = text === undefined ? undefined : parseDrawing(text)
  if (result === undefined || !result.ok) {
    throw new WorkspaceError('invalid-file', `${id} does not parse`)
  }
  return result.doc
}

function isQuota(error: unknown): boolean {
  return (error as { name?: unknown } | null)?.name === 'QuotaExceededError'
}

function mapError(error: unknown): unknown {
  return isQuota(error) ? new WorkspaceError('quota', 'the browser has no storage left') : error
}

function request<T>(source: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    source.addEventListener('success', () => resolve(source.result))
    source.addEventListener('error', () => reject(source.error))
  })
}

/** Every value of a cursor, in its direction, at most `limit`. */
function collect<T>(source: IDBRequest<IDBCursorWithValue | null>, limit = Infinity): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const values: T[] = []
    source.addEventListener('error', () => reject(source.error))
    source.addEventListener('success', () => {
      const cursor = source.result
      if (cursor === null || values.length >= limit) {
        resolve(values)
        return
      }
      values.push(cursor.value as T)
      cursor.continue()
    })
  })
}

/** The primary keys a key cursor walks, in its direction. */
function collectKeys(source: IDBRequest<IDBCursor | null>): Promise<IDBValidKey[]> {
  return new Promise((resolve, reject) => {
    const keys: IDBValidKey[] = []
    source.addEventListener('error', () => reject(source.error))
    source.addEventListener('success', () => {
      const cursor = source.result
      if (cursor === null) {
        resolve(keys)
        return
      }
      keys.push(cursor.primaryKey)
      cursor.continue()
    })
  })
}

/** The primary key range that holds the rows of one id in a store keyed `[id, x]`. */
const rowsOf = (id: DrawingId): IDBKeyRange => IDBKeyRange.bound([id, ''], [id, HIGH])

function openDatabase(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const opening = factory.open(name, 1)
    opening.addEventListener('upgradeneeded', () => {
      const db = opening.result
      db.createObjectStore(META, { keyPath: 'id' })
      db.createObjectStore(TEXTS)
      const revisions = db.createObjectStore(REVISIONS, { keyPath: ['id', 'rev'] })
      revisions.createIndex(BY_AT, ['id', 'at'])
      db.createObjectStore(TRASH, { keyPath: ['id', 'trashedAt'] })
      db.createObjectStore(FOLDERS, { keyPath: 'path' })
    })
    opening.addEventListener('success', () => resolve(opening.result))
    opening.addEventListener('error', () => reject(opening.error))
  })
}

/**
 * Firefox throws here when cookies or site data are blocked for the site. Without a channel, changes reach this
 * store's own watchers only, which every later use already allows for.
 */
function openChannel(
  ChannelClass: typeof BroadcastChannel | undefined,
  name: string,
): BroadcastChannel | undefined {
  if (ChannelClass === undefined) return undefined
  try {
    return new ChannelClass(name)
  } catch {
    return undefined
  }
}

export function createIdbWorkspace(options: IdbWorkspaceOptions = {}): IdbWorkspace {
  const name = options.name ?? 'basalt-ui-draw'
  const now = options.now ?? Date.now
  const historyLimit = options.historyLimit ?? DEFAULT_HISTORY_LIMIT
  const trashDays = options.trashDays ?? 30
  const factory = options.indexedDB ?? globalThis.indexedDB
  const ChannelClass =
    options.BroadcastChannel ??
    (typeof BroadcastChannel === 'undefined' ? undefined : BroadcastChannel)

  let opened: Promise<IDBDatabase> | undefined
  /**
   * The one connection. A failed open is not kept, nor one the browser closed or another tab wants to upgrade or
   * delete: the next call opens again.
   */
  const database = (): Promise<IDBDatabase> => {
    if (opened !== undefined) return opened
    const opening = openDatabase(factory, name)
    opened = opening
    const drop = (): void => {
      if (opened === opening) opened = undefined
    }
    // registered before any caller's own, so the listeners are on the connection before its first use
    opening.then((db) => {
      db.addEventListener('close', drop)
      db.addEventListener('versionchange', () => {
        db.close()
        drop()
      })
    }, drop) // the caller gets the error
    return opening
  }

  const listeners = new Map<DrawingId, Set<(change: Change) => void>>()

  /** Delivered on a microtask, and only to a listener still subscribed then. */
  const deliver = (change: Change): void => {
    const set = listeners.get(change.id)
    if (set === undefined) return
    for (const listener of set) {
      void Promise.resolve().then(() => (set.has(listener) ? listener(change) : undefined))
    }
  }

  const channel = openChannel(ChannelClass, name)
  if (channel !== undefined) {
    channel.addEventListener('message', (event: MessageEvent) => {
      const change = event.data as Partial<Change> | null
      if (typeof change?.id !== 'string') return
      deliver({ id: change.id, rev: typeof change.rev === 'string' ? change.rev : null })
    })
  }

  /** After a commit: this store's watchers, then the other tabs'. */
  const announce = (...changes: Change[]): void => {
    for (const change of changes) {
      deliver(change)
      channel?.postMessage(change)
    }
  }

  /**
   * Runs `work` in one transaction and resolves once it committed. An error aborts it; a quota error becomes
   * WorkspaceError("quota"). `work` may await IndexedDB requests and nothing else.
   */
  const transact = async <T>(
    stores: string[],
    mode: IDBTransactionMode,
    work: (tx: IDBTransaction) => Promise<T>,
  ): Promise<T> => {
    const db = await database()
    const tx = db.transaction(stores, mode)
    const done = new Promise<void>((resolve, reject) => {
      tx.addEventListener('complete', () => resolve())
      tx.addEventListener('abort', () => reject(tx.error ?? new Error('the transaction aborted')))
    })
    done.catch(() => undefined)
    let value: T
    try {
      value = await work(tx)
    } catch (error) {
      try {
        tx.abort()
      } catch {
        // already finished or aborted by the failed request
      }
      await done.catch(() => undefined)
      throw mapError(error)
    }
    try {
      await done
    } catch (error) {
      throw mapError(error)
    }
    return value
  }

  /** Deletes the trash rows older than the retention; run first in every transaction that touches the trash. */
  const purge = async (tx: IDBTransaction): Promise<void> => {
    const cutoff = iso(now() - trashDays * DAY_MS)
    const trash = tx.objectStore(TRASH)
    // Keys only: a purge never loads a trashed drawing's text.
    const keys = await collectKeys(trash.openKeyCursor())
    const expired = keys.filter((key) => (key as [string, string])[1] <= cutoff)
    for (const key of expired) trash.delete(key)
  }

  /** Keeps at most `historyLimit` revisions of `id`; walks the index by keys, so no revision text is read. */
  const trim = async (tx: IDBTransaction, id: DrawingId): Promise<void> => {
    const revisions = tx.objectStore(REVISIONS)
    const newestFirst = await collectKeys(revisions.index(BY_AT).openKeyCursor(rowsOf(id), 'prev'))
    for (const key of newestFirst.slice(historyLimit)) revisions.delete(key)
  }

  const list = async (listOptions: { folder?: string; trash?: boolean } = {}): Promise<Listing> => {
    const folder = listOptions.folder ?? ''
    if (folder !== '') assertFolder(folder)
    const inFolder = (path: string): boolean => folder === '' || path.startsWith(`${folder}/`)

    let entries: DrawingEntry[]
    let made: string[] = []
    if (listOptions.trash) {
      entries = await transact([TRASH], 'readwrite', async (tx) => {
        await purge(tx)
        const rows = (await request(tx.objectStore(TRASH).getAll())) as TrashRow[]
        return rows.map((row) => ({
          id: row.id,
          rev: row.rev,
          size: row.size,
          updatedAt: row.updatedAt,
          trashedAt: row.trashedAt,
        }))
      })
    } else {
      ;[entries, made] = await transact([META, FOLDERS], 'readonly', async (tx) => {
        const [rows, paths] = await Promise.all([
          request(tx.objectStore(META).getAll()) as Promise<MetaRow[]>,
          request(tx.objectStore(FOLDERS).getAllKeys()) as Promise<string[]>,
        ])
        return [
          rows.map(({ id, rev, size, updatedAt }) => ({ id, rev, size, updatedAt })),
          paths,
        ] as [DrawingEntry[], string[]]
      })
    }
    const paths = entries.flatMap((entry) => ancestors(entry.id))
    for (const path of made) paths.push(...ancestors(path), path)
    return {
      folders: Array.from(new Set(paths.filter(inFolder))).toSorted(byCodeUnits),
      drawings: entries
        .filter((entry) => inFolder(entry.id))
        .toSorted(
          (a, b) => byCodeUnits(a.id, b.id) || byCodeUnits(b.trashedAt ?? '', a.trashedAt ?? ''),
        ),
    }
  }

  const read = async (id: DrawingId): Promise<{ doc: DrawingFile; rev: Rev }> => {
    assertDrawingId(id)
    const [meta, text] = await transact([META, TEXTS], 'readonly', async (tx) => {
      const found = (await request(tx.objectStore(META).get(id))) as MetaRow | undefined
      if (found === undefined) throw notFound(id)
      return [found, (await request(tx.objectStore(TEXTS).get(id))) as string | undefined] as const
    })
    return { doc: parsed(id, text), rev: meta.rev }
  }

  const save = async (
    id: DrawingId,
    doc: DrawingFile,
    baseRev: Rev | null,
  ): Promise<SaveResult> => {
    assertDrawingId(id)
    const text = serialiseDrawing(doc)
    const rev = await revOf(text)
    const size = utf8(text).length
    const result = await transact([META, TEXTS, REVISIONS], 'readwrite', async (tx) => {
      const metas = tx.objectStore(META)
      const texts = tx.objectStore(TEXTS)
      const existing = (await request(metas.get(id))) as MetaRow | undefined
      if (existing === undefined && baseRev !== null) throw notFound(id)
      const oldText =
        existing === undefined ? undefined : ((await request(texts.get(id))) as string | undefined)
      if (existing !== undefined && existing.rev !== baseRev) {
        return { ok: false, conflict: { rev: existing.rev, doc: parsed(id, oldText) } } as const
      }
      if (existing?.rev === rev) return { ok: true, rev, changed: false } as const

      const revisions = tx.objectStore(REVISIONS)
      if (existing !== undefined) {
        if (oldText === undefined) throw new WorkspaceError('invalid-file', `${id} has no text`)
        const snapshot: RevisionRow = {
          id,
          rev: existing.rev,
          at: existing.updatedAt,
          size: existing.size,
          text: oldText,
        }
        revisions.put(snapshot)
      }
      // The new content may equal an old revision: it is the current one now, not also a snapshot.
      revisions.delete([id, rev])
      // Strictly after the previous save, so the history of one drawing has a total order.
      const at = Math.max(now(), existing === undefined ? 0 : Date.parse(existing.updatedAt) + 1)
      metas.put({ id, rev, size, updatedAt: iso(at) } satisfies MetaRow)
      texts.put(text, id)
      await trim(tx, id)
      return { ok: true, rev, changed: true } as const
    })
    if (!result.ok) return result
    if (result.changed) announce({ id, rev })
    return { ok: true, rev }
  }

  const move = async (from: DrawingId, to: DrawingId): Promise<void> => {
    assertDrawingId(from)
    assertDrawingId(to)
    const rev = await transact([META, TEXTS, REVISIONS], 'readwrite', async (tx) => {
      const metas = tx.objectStore(META)
      const texts = tx.objectStore(TEXTS)
      const revisions = tx.objectStore(REVISIONS)
      const meta = (await request(metas.get(from))) as MetaRow | undefined
      if (meta === undefined) throw notFound(from)
      if (from === to) return null
      if ((await request(metas.getKey(to))) !== undefined) {
        throw new WorkspaceError('exists', `${to} already exists`)
      }
      const text = (await request(texts.get(from))) as string | undefined
      const rows = (await request(revisions.getAll(rowsOf(from)))) as RevisionRow[]
      metas.delete(from)
      texts.delete(from)
      revisions.delete(rowsOf(from))
      metas.put({ ...meta, id: to } satisfies MetaRow)
      if (text !== undefined) texts.put(text, to)
      for (const row of rows) revisions.put({ ...row, id: to })
      return meta.rev
    })
    if (rev !== null) announce({ id: from, rev: null }, { id: to, rev })
  }

  const mkdir = async (folder: string): Promise<void> => {
    assertFolder(folder)
    await transact([FOLDERS], 'readwrite', async (tx) => {
      tx.objectStore(FOLDERS).put({ path: folder })
    })
  }

  const trash = async (id: DrawingId): Promise<void> => {
    assertDrawingId(id)
    await transact([META, TEXTS, REVISIONS, TRASH], 'readwrite', async (tx) => {
      await purge(tx)
      const metas = tx.objectStore(META)
      const texts = tx.objectStore(TEXTS)
      const revisions = tx.objectStore(REVISIONS)
      const trashed = tx.objectStore(TRASH)
      const meta = (await request(metas.get(id))) as MetaRow | undefined
      if (meta === undefined) throw notFound(id)
      const text = (await request(texts.get(id))) as string | undefined
      if (text === undefined) throw new WorkspaceError('invalid-file', `${id} has no text`)
      const rows = (await request(revisions.getAll(rowsOf(id)))) as RevisionRow[]
      // Two copies of one id trashed within a millisecond keep distinct keys and a clear newest.
      const earlier = (await request(trashed.getAll(rowsOf(id)))) as TrashRow[]
      const newest = earlier.reduce((latest, row) => Math.max(latest, Date.parse(row.trashedAt)), 0)
      const trashedAt = iso(Math.max(now(), newest + 1))
      metas.delete(id)
      texts.delete(id)
      revisions.delete(rowsOf(id))
      trashed.put({ ...meta, trashedAt, text, revisions: rows } satisfies TrashRow)
    })
    announce({ id, rev: null })
  }

  const restore = async (id: DrawingId): Promise<DrawingId> => {
    assertDrawingId(id)
    const rev = await transact([META, TEXTS, REVISIONS, TRASH], 'readwrite', async (tx) => {
      await purge(tx)
      const trashed = tx.objectStore(TRASH)
      const copies = (await request(trashed.getAll(rowsOf(id)))) as TrashRow[]
      // Keys sort by trashedAt within an id, so the last copy is the newest.
      const newest = copies.at(-1)
      if (newest === undefined) throw new WorkspaceError('not-found', `no trashed drawing ${id}`)
      const metas = tx.objectStore(META)
      if ((await request(metas.getKey(id))) !== undefined) {
        throw new WorkspaceError('exists', `${id} already exists`)
      }
      trashed.delete([id, newest.trashedAt])
      metas.put({
        id,
        rev: newest.rev,
        size: newest.size,
        updatedAt: newest.updatedAt,
      } satisfies MetaRow)
      tx.objectStore(TEXTS).put(newest.text, id)
      for (const row of newest.revisions) tx.objectStore(REVISIONS).put(row)
      return newest.rev
    })
    announce({ id, rev })
    return id
  }

  const history = async (
    id: DrawingId,
    historyOptions: { limit?: number } = {},
  ): Promise<RevisionEntry[]> => {
    assertDrawingId(id)
    const limit = historyOptions.limit ?? DEFAULT_HISTORY_LIMIT
    return transact([META, REVISIONS], 'readonly', async (tx) => {
      const meta = (await request(tx.objectStore(META).get(id))) as MetaRow | undefined
      if (meta === undefined) throw notFound(id)
      const older = await collect<RevisionRow>(
        tx.objectStore(REVISIONS).index(BY_AT).openCursor(rowsOf(id), 'prev'),
        Math.max(0, limit - 1),
      )
      return [{ rev: meta.rev, at: meta.updatedAt, size: meta.size }, ...older]
        .slice(0, limit)
        .map(({ rev, at, size }) => ({ rev, at, size }))
    })
  }

  const readRevision = async (id: DrawingId, rev: Rev): Promise<DrawingFile> => {
    assertDrawingId(id)
    const text = await transact([META, TEXTS, REVISIONS], 'readonly', async (tx) => {
      const meta = (await request(tx.objectStore(META).get(id))) as MetaRow | undefined
      if (meta === undefined) throw notFound(id)
      if (meta.rev === rev)
        return (await request(tx.objectStore(TEXTS).get(id))) as string | undefined
      const row = (await request(tx.objectStore(REVISIONS).get([id, rev]))) as
        | RevisionRow
        | undefined
      if (row === undefined) {
        throw new WorkspaceError('not-found', `${id} has no revision ${rev}`)
      }
      return row.text
    })
    return parsed(id, text)
  }

  const watch = (id: DrawingId, onChange: (change: Change) => void): (() => void) => {
    assertDrawingId(id)
    const set = listeners.get(id) ?? new Set()
    listeners.set(id, set)
    set.add(onChange)
    return () => {
      set.delete(onChange)
      if (set.size === 0 && listeners.get(id) === set) listeners.delete(id)
    }
  }

  const close = (): void => {
    channel?.close()
    void opened?.then(
      (db) => db.close(),
      () => undefined, // it never opened
    )
  }

  return { list, read, save, move, mkdir, trash, restore, history, readRevision, watch, close }
}
