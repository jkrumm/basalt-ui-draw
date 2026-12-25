// A Workspace over a folder of `*.excalidraw` files: the folder is the store, so an agent that writes a file
// with its own tools is a writer like any other. A save is atomic (temp file, fsync, rename) and checked against
// the base revision under a lock file; every overwrite first leaves a snapshot in the state folder (state-dir.ts);
// a trash keeps a removed drawing for 30 days (trash.ts); `watch` sees an outside rename write (watch.ts);
// `history` lists the snapshots and, in a git work tree, the commits (history-git.ts).

import { createHash, randomBytes } from 'node:crypto'
import { readFileSync, realpathSync, statSync } from 'node:fs'
import type { Stats } from 'node:fs'
import { mkdir, open, readdir, realpath, rename, rm, stat } from 'node:fs/promises'
import { basename, dirname, join, sep } from 'node:path'
import {
  WorkspaceError,
  assertDrawingId,
  parseDrawing,
  revOf,
  serialiseDrawing,
  validateDrawingId,
} from '../core/index.js'
import type {
  Change,
  DrawingEntry,
  DrawingFile,
  DrawingId,
  Listing,
  Rev,
  RevisionEntry,
  SaveResult,
  Workspace,
} from '../core/index.js'
import { createSnapshotStore } from './snapshot.js'
import type { HistorySource, SnapshotStore } from './snapshot.js'
import { gitHistorySource } from './history-git.js'
import { insideGitWorkTree, resolveStateDir } from './state-dir.js'
import { createTrash, moveFile } from './trash.js'
import type { Trash } from './trash.js'
import { createWatchHub } from './watch.js'
import type { WatchHub } from './watch.js'

/** What a source of history may need to find its files. */
export interface HistoryContext {
  /** The real path of the root. */
  root: string
  stateDir: string
  /** The built-in snapshot source, for a list that keeps it beside another. */
  snapshots: HistorySource
}

export interface FsWorkspaceOptions {
  /** The folder of drawings. It is created when missing. */
  root: string
  /** Where snapshots, locks and the trash live; see `resolveStateDir`. */
  stateDir?: string
  /** The clock in epoch milliseconds, for the trash; defaults to `Date.now`. */
  now?: () => number
  /** Snapshots kept per drawing; defaults to 50. */
  historyLimit?: number
  /** Days a trashed drawing is kept; defaults to 30. */
  trashDays?: number
  /** The sources `history` merges, replacing the default: the snapshots, plus the git commits when the root is in a work tree. */
  historySources?: HistorySource[] | ((context: HistoryContext) => HistorySource[])
}

export interface FsWorkspace extends Workspace {
  /** Stops every watcher. */
  close(): void
}

const DEFAULT_LIMIT = 50
const LOCK_RETRY_MS = 20
const LOCK_WAIT_MS = 2000
const LOCK_STALE_MS = 10_000
const LIST_BATCH = 32

interface Loaded {
  rev: Rev
  /** Byte length of the canonical text, or of the raw bytes when the file does not parse. */
  size: number
  /** Epoch milliseconds of the last change of the file. */
  at: number
  /** `null` when the file does not parse. */
  doc: DrawingFile | null
}

/** What a listing needs of a file; the parsed drawing is never cached. */
type Meta = Omit<Loaded, 'doc'>

function code(error: unknown): unknown {
  return (error as { code?: unknown }).code
}

function isMissing(error: unknown): boolean {
  return code(error) === 'ENOENT' || code(error) === 'ENOTDIR'
}

/** Whether the real location of `path` is the root or inside it. A path that does not exist is inside: there is nothing to refuse. */
function isInside(root: string, path: string): boolean {
  let real: string
  try {
    real = realpathSync(path)
  } catch (error) {
    if (isMissing(error)) return true
    throw error
  }
  const realRoot = realpathSync(root)
  return real === realRoot || real.startsWith(realRoot + sep)
}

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

function assertFolder(folder: string): void {
  if (validateDrawingId(`${folder}/x.excalidraw`) !== null) {
    throw new WorkspaceError('invalid-id', `${JSON.stringify(folder)} is not a valid folder`)
  }
}

function pause(ms: number): Promise<void> {
  return new Promise((done) => {
    setTimeout(done, ms)
  })
}

/** What `load` reads of a file's bytes: the rev of the canonical drawing, or of the bytes when they are no drawing. */
async function fromBytes(bytes: Buffer, at: number): Promise<Loaded> {
  const parsed = parseDrawing(bytes.toString('utf8'))
  if (!parsed.ok) {
    const rev = createHash('sha256').update(bytes).digest('hex')
    return { rev, size: bytes.length, at, doc: null }
  }
  const canonical = serialiseDrawing(parsed.doc)
  return { rev: await revOf(canonical), size: Buffer.byteLength(canonical), at, doc: parsed.doc }
}

/** A watch's baseline: the file read now, synchronously, so a write made later can never be part of it. */
function baselineOf(root: string, path: string): () => Promise<Rev | null> {
  let bytes: Buffer | null = null
  let failure: unknown = null
  try {
    // A file whose real location leaves the root is no drawing of the store, as read refuses it.
    if (isInside(root, path)) {
      const info = statSync(path, { throwIfNoEntry: false })
      bytes = info?.isFile() ? readFileSync(path) : null
    }
  } catch (error) {
    if (!isMissing(error)) failure = error
  }
  return async () => {
    if (failure !== null) throw failure
    return bytes === null ? null : (await fromBytes(bytes, 0)).rev
  }
}

/** Reads a file in one go. `null` when it is gone or no regular file. */
async function load(path: string): Promise<Loaded | null> {
  let handle
  try {
    handle = await open(path, 'r')
  } catch (error) {
    if (isMissing(error)) return null
    throw error
  }
  try {
    const info = await handle.stat()
    if (!info.isFile()) return null
    return await fromBytes(await handle.readFile(), info.mtimeMs)
  } finally {
    await handle.close()
  }
}

/**
 * Whether a move from `source` to the existing `destination` changes only the case of the file's own name, on a
 * disk that ignores case: both paths name one file, and the folder lists no entry under the new name. A folder
 * part that differs in case is not one: a rename leaves the folder's name as it is.
 */
async function renamesCase(source: string, destination: string, taken: Stats): Promise<boolean> {
  const folder = dirname(source)
  const name = basename(destination)
  if (dirname(destination) !== folder) return false
  if (name.toLowerCase() !== basename(source).toLowerCase()) return false
  const info = await stat(source)
  if (info.ino !== taken.ino || info.dev !== taken.dev) return false
  return !(await readdir(folder)).includes(name)
}

/** Temp file in the same directory, fsync, rename over the target. */
async function writeAtomic(path: string, text: string): Promise<void> {
  const temp = join(dirname(path), `.${basename(path)}.${randomBytes(6).toString('hex')}.tmp`)
  try {
    const handle = await open(temp, 'wx')
    try {
      await handle.writeFile(text)
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(temp, path)
  } catch (error) {
    await rm(temp, { force: true })
    throw error
  }
}

interface Context {
  /** The real path of the root. */
  root: string
  stateDir: string
  snapshots: SnapshotStore
  trash: Trash
  hub: WatchHub
  sources: HistorySource[]
}

export function createFsWorkspace(options: FsWorkspaceOptions): FsWorkspace {
  const now = options.now ?? Date.now
  const historyLimit = options.historyLimit ?? DEFAULT_LIMIT
  const trashDays = options.trashDays ?? 30

  /** Listings read a file again only when its stat changed. */
  const metaCache = new Map<string, { mtimeMs: number; size: number; loaded: Meta }>()
  const meta = async (path: string): Promise<Meta | null> => {
    let info
    try {
      info = await stat(path)
    } catch (error) {
      if (isMissing(error)) return null
      throw error
    }
    if (!info.isFile()) return null
    const hit = metaCache.get(path)
    if (hit !== undefined && hit.mtimeMs === info.mtimeMs && hit.size === info.size)
      return hit.loaded
    const full = await load(path)
    if (full === null) return null
    const loaded = { rev: full.rev, size: full.size, at: full.at }
    metaCache.set(path, { mtimeMs: info.mtimeMs, size: info.size, loaded })
    return loaded
  }

  const setup = async (): Promise<Context> => {
    await mkdir(options.root, { recursive: true })
    const root = await realpath(options.root)
    const stateDir = await resolveStateDir(root, options.stateDir)
    const snapshots = createSnapshotStore(stateDir)
    const sourceOption = options.historySources
    const sources =
      typeof sourceOption === 'function'
        ? sourceOption({ root, stateDir, snapshots: snapshots.source })
        : (sourceOption ?? [
            snapshots.source,
            ...((await insideGitWorkTree(root)) ? [gitHistorySource(root)] : []),
          ])
    const hub = createWatchHub({
      root,
      pathOf: (id) => join(root, ...id.split('/')),
      // A path whose real location leaves the root has no rev here, as read refuses it.
      revOf: async (path) => (isInside(root, path) ? ((await load(path))?.rev ?? null) : null),
    })
    return {
      root,
      stateDir,
      snapshots,
      trash: createTrash({ stateDir, now, days: trashDays }),
      hub,
      sources,
    }
  }
  let ready: Promise<Context> | undefined
  let opened: Context | undefined
  /** Watchers that wait for the store: a failed setup leaves them here for the next one that works. */
  const waiting = new Set<(hub: WatchHub) => void>()
  const context = (): Promise<Context> => {
    ready ??= setup().then(
      (made) => {
        opened = made
        for (const attach of waiting) attach(made.hub)
        waiting.clear()
        return made
      },
      (error: unknown) => {
        // A failure is not kept: the next call sets the store up again.
        ready = undefined
        throw error
      },
    )
    return ready
  }

  /** The absolute path of a relative path, refused when its real location leaves the root. */
  const inside = async (relative: string): Promise<string> => {
    const { root } = await context()
    const full = join(root, ...relative.split('/'))
    for (let existing = full; ; existing = dirname(existing)) {
      let real: string
      try {
        real = await realpath(existing)
      } catch (error) {
        if (isMissing(error) && existing !== root) continue
        throw error
      }
      if (real !== root && !real.startsWith(root + sep)) {
        throw new WorkspaceError('invalid-id', `${JSON.stringify(relative)} leaves the root`)
      }
      return full
    }
  }

  const target = async (id: DrawingId): Promise<string> => {
    assertDrawingId(id)
    return inside(id)
  }

  const acquire = async (stateDir: string, id: DrawingId): Promise<string> => {
    const dir = join(stateDir, 'locks')
    const path = join(dir, `${createHash('sha1').update(id).digest('hex')}.lock`)
    await mkdir(dir, { recursive: true })
    const deadline = Date.now() + LOCK_WAIT_MS
    for (;;) {
      try {
        const handle = await open(path, 'wx')
        await handle.close()
        return path
      } catch (error) {
        if (code(error) !== 'EEXIST') throw error
      }
      try {
        const info = await stat(path)
        if (Date.now() - info.mtimeMs > LOCK_STALE_MS) {
          await rm(path, { force: true })
          continue
        }
      } catch (error) {
        if (isMissing(error)) continue
        throw error
      }
      if (Date.now() > deadline) throw new Error(`could not lock ${id} within ${LOCK_WAIT_MS} ms`)
      await pause(LOCK_RETRY_MS)
    }
  }

  /** Runs `action` holding the lock of each id, taken in sorted order so two callers cannot deadlock. */
  const locked = async <T>(ids: DrawingId[], action: () => Promise<T>): Promise<T> => {
    const { stateDir } = await context()
    const held: string[] = []
    try {
      for (const id of new Set(ids.toSorted(byCodeUnits))) held.push(await acquire(stateDir, id))
      return await action()
    } finally {
      for (const path of held.toReversed()) await rm(path, { force: true })
    }
  }

  const entryOf = (id: DrawingId, loaded: Meta, trashedAt?: number): DrawingEntry => {
    const base = { id, rev: loaded.rev, size: loaded.size, updatedAt: iso(loaded.at) }
    return trashedAt === undefined ? base : { ...base, trashedAt: iso(trashedAt) }
  }

  const walk = async (
    directory: string,
    prefix: string,
    folders: string[],
    files: string[],
  ): Promise<void> => {
    let entries
    try {
      entries = await readdir(directory, { withFileTypes: true })
    } catch (error) {
      if (isMissing(error)) return
      throw error
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
      const relative = prefix + entry.name
      if (entry.isDirectory()) {
        folders.push(relative)
        await walk(join(directory, entry.name), `${relative}/`, folders, files)
      } else if (entry.isFile() && validateDrawingId(relative) === null) {
        files.push(relative)
      }
    }
  }

  const list = async (listOptions: { folder?: string; trash?: boolean } = {}): Promise<Listing> => {
    const { root, trash } = await context()
    const folder = listOptions.folder ?? ''
    if (folder !== '') assertFolder(folder)
    const inFolder = (path: string): boolean => folder === '' || path.startsWith(`${folder}/`)

    let folders: string[] = []
    let drawings: DrawingEntry[] = []
    if (listOptions.trash) {
      const entries: DrawingEntry[] = []
      for (const file of await trash.list()) {
        const loaded = await meta(file.path)
        if (loaded !== null) entries.push(entryOf(file.id, loaded, file.trashedAt))
      }
      drawings = entries.filter((entry) => inFolder(entry.id))
      folders = drawings.flatMap((entry) => ancestors(entry.id))
    } else {
      const start = folder === '' ? root : await inside(folder)
      const files: string[] = []
      await walk(start, folder === '' ? '' : `${folder}/`, folders, files)
      for (let index = 0; index < files.length; index += LIST_BATCH) {
        const batch = files.slice(index, index + LIST_BATCH)
        const loaded = await Promise.all(batch.map((id) => meta(join(root, ...id.split('/')))))
        batch.forEach((id, position) => {
          const found = loaded[position]
          if (found !== null && found !== undefined) drawings.push(entryOf(id, found))
        })
      }
    }
    return {
      folders: Array.from(new Set(folders.filter(inFolder))).toSorted(byCodeUnits),
      drawings: drawings.toSorted(
        (a, b) => byCodeUnits(a.id, b.id) || byCodeUnits(b.trashedAt ?? '', a.trashedAt ?? ''),
      ),
    }
  }

  const read = async (id: DrawingId): Promise<{ doc: DrawingFile; rev: Rev }> => {
    const path = await target(id)
    const loaded = await load(path)
    if (loaded === null) throw new WorkspaceError('not-found', `no drawing ${id}`)
    if (loaded.doc === null) throw new WorkspaceError('invalid-file', `${id} does not parse`)
    return { doc: loaded.doc, rev: loaded.rev }
  }

  const save = async (
    id: DrawingId,
    doc: DrawingFile,
    baseRev: Rev | null,
  ): Promise<SaveResult> => {
    const path = await target(id)
    const text = serialiseDrawing(doc)
    const rev = await revOf(text)
    const { snapshots, hub } = await context()

    const outcome = await locked([id], async (): Promise<SaveResult & { replaced?: Rev }> => {
      const current = await load(path)
      if (current === null) {
        if (baseRev !== null) throw new WorkspaceError('not-found', `no drawing ${id}`)
        await mkdir(dirname(path), { recursive: true })
        await writeAtomic(path, text)
        return { ok: true, rev }
      }
      if (current.doc === null) {
        // A file that does not parse can be replaced by whoever saw its raw bytes' rev.
        if (baseRev !== current.rev)
          throw new WorkspaceError('invalid-file', `${id} does not parse`)
      } else if (baseRev !== current.rev) {
        return { ok: false, conflict: { rev: current.rev, doc: current.doc } }
      } else if (current.rev === rev) {
        return { ok: true, rev }
      }
      // The caller may commit minutes later, so the version being replaced is kept first, git folder or not.
      await snapshots.write(id, current.rev, path)
      await writeAtomic(path, text)
      return { ok: true, rev, replaced: current.rev }
    })

    if (!outcome.ok) return outcome
    if (outcome.replaced !== undefined) {
      await snapshots.prune(id, historyLimit, outcome.replaced)
    }
    hub.report(id, rev)
    return { ok: true, rev }
  }

  const move = async (from: DrawingId, to: DrawingId): Promise<void> => {
    assertDrawingId(to)
    const source = await target(from)
    const destination = await target(to)
    const { snapshots, hub } = await context()
    await locked([from, to], async () => {
      if ((await load(source)) === null) throw new WorkspaceError('not-found', `no drawing ${from}`)
      if (from === to) return
      const taken = await stat(destination).catch(() => null)
      if (taken !== null && !(await renamesCase(source, destination, taken))) {
        throw new WorkspaceError('exists', `${to} already exists`)
      }
      await mkdir(dirname(destination), { recursive: true })
      await moveFile(source, destination)
      metaCache.delete(source)
      await snapshots.move(from, to)
      hub.report(from, null)
      hub.report(to, (await load(destination))?.rev ?? null)
    })
  }

  const mkdirFolder = async (folder: string): Promise<void> => {
    assertFolder(folder)
    await mkdir(await inside(folder), { recursive: true })
  }

  const trash = async (id: DrawingId): Promise<void> => {
    const path = await target(id)
    const { trash: store, hub } = await context()
    await locked([id], async () => {
      if ((await load(path)) === null) throw new WorkspaceError('not-found', `no drawing ${id}`)
      await store.put(id, path)
      metaCache.delete(path)
      hub.report(id, null)
    })
  }

  const restore = async (id: DrawingId): Promise<DrawingId> => {
    const path = await target(id)
    const { trash: store, hub } = await context()
    return locked([id], async () => {
      const newest = await store.newest(id)
      if (newest === null) throw new WorkspaceError('not-found', `no trashed drawing ${id}`)
      if ((await stat(path).catch(() => null)) !== null) {
        throw new WorkspaceError('exists', `${id} already exists`)
      }
      await store.take(newest, path)
      hub.report(id, (await load(path))?.rev ?? null)
      return id
    })
  }

  const history = async (
    id: DrawingId,
    historyOptions: { limit?: number } = {},
  ): Promise<RevisionEntry[]> => {
    const path = await target(id)
    const { sources } = await context()
    const limit = historyOptions.limit ?? DEFAULT_LIMIT
    const current = await load(path)
    if (current === null) throw new WorkspaceError('not-found', `no drawing ${id}`)
    const earlier = (await Promise.all(sources.map((source) => source.list(id, limit))))
      .flat()
      .toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at))
    return [{ rev: current.rev, at: iso(current.at), size: current.size }, ...earlier].slice(
      0,
      limit,
    )
  }

  const readRevision = async (id: DrawingId, rev: Rev): Promise<DrawingFile> => {
    const path = await target(id)
    const { sources } = await context()
    const current = await load(path)
    if (current?.rev === rev && current.doc !== null) return current.doc
    for (const source of sources) {
      const found = await source.read(id, rev)
      if (found !== null) return found
    }
    throw new WorkspaceError('not-found', `${id} has no revision ${rev}`)
  }

  const watch = (id: DrawingId, onChange: (change: Change) => void): (() => void) => {
    assertDrawingId(id)
    let stop: (() => void) | null = null
    // The baseline is read now, before the store is set up, so a write right after `watch` is a change.
    const baseline = baselineOf(options.root, join(options.root, ...id.split('/')))
    const attach = (hub: WatchHub): void => {
      stop = hub.watch(id, onChange, baseline)
    }
    // Attached at once when the store is set up; otherwise when it is.
    if (opened !== undefined) attach(opened.hub)
    else {
      waiting.add(attach)
      context().catch((error: unknown) => {
        console.error(`basalt-ui-draw: ${id} is not watched yet, the store did not open`, error)
      })
    }
    return () => {
      waiting.delete(attach)
      stop?.()
    }
  }

  const close = (): void => {
    waiting.clear()
    // A store that did not open holds no watcher; the call that asked for it got the error.
    ready?.then(
      ({ hub }) => hub.close(),
      () => undefined,
    )
  }

  return {
    list,
    read,
    save,
    move,
    mkdir: mkdirFolder,
    trash,
    restore,
    history,
    readRevision,
    watch,
    close,
  }
}
