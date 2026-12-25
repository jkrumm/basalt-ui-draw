/**
 * The Workspace of one account on Postgres and the object store. The rev compare-and-set on the drawing's row is the
 * one place a save is decided: the scene is written under a fresh key before it, and only the row names it.
 */
import {
  WorkspaceError,
  assertDrawingId,
  parseDrawing,
  revOf,
  sceneHash,
  serialiseDrawing,
  validateDrawingId,
} from 'basalt-ui-draw/core'
import type { Log } from 'basalt-server/telemetry'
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
} from 'basalt-ui-draw/core'
import { and, desc, eq, gt, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import { withoutParameters } from '../db/client.ts'
import type { Database } from '../db/client.ts'
import { drawing, folder, revision } from '../db/store-schema.ts'
import { discard, drawingKey, previewFolder, previewName } from './keys.ts'
import type { ObjectStore } from './object-store.ts'
import { assertFolderRoom, assertQuota } from './quota.ts'

/** Revisions kept per drawing, the current one among them. */
export const HISTORY_KEPT = 20
export const TRASH_DAYS = 30
export const DAY_MS = 86_400_000
const DEFAULT_HISTORY_LIMIT = 50

export type ServerWorkspaceOptions = {
  readonly db: Database['db']
  readonly objects: ObjectStore
  readonly accountId: string
  /** Epoch milliseconds */
  readonly clock: () => number
  readonly log: Pick<Log, 'error'>
}

type Row = typeof drawing.$inferSelect

// Per process: a second instance during a rollout does not see the first's writes.
const listeners = new Map<string, Set<(change: Change) => void>>()

function byCodeUnits(a: string, b: string): number {
  if (a < b) return -1
  return a > b ? 1 : 0
}

/** Every folder above `path`, nearest the root first. */
function ancestors(path: string): string[] {
  const segments = path.split('/')
  return segments.slice(1).map((_, index) => segments.slice(0, index + 1).join('/'))
}

/** A folder is valid where a drawing inside it would be. */
function assertFolder(path: string): void {
  if (validateDrawingId(`${path}/x.excalidraw`) !== null) {
    throw new WorkspaceError('invalid-id', `${JSON.stringify(path)} is not a valid folder`)
  }
}

const notFound = (id: DrawingId) => new WorkspaceError('not-found', `no drawing ${id}`)

/** Postgres's `unique_violation`, as the driver's error under Drizzle's. */
function isTaken(error: unknown): boolean {
  const cause = error instanceof Error ? (error.cause ?? error) : error
  return typeof cause === 'object' && cause !== null && 'code' in cause && cause.code === '23505'
}

export function createServerWorkspace(options: ServerWorkspaceOptions): Workspace {
  const { db, objects, accountId, clock, log } = options

  const owned = eq(drawing.accountId, accountId)
  const live = (path: string) => and(owned, eq(drawing.path, path), isNull(drawing.trashedAt))
  /** In the trash and not yet due: the sweep removes the rest, which reads as gone already. */
  const kept = () =>
    and(
      isNotNull(drawing.trashedAt),
      gt(drawing.trashedAt, new Date(clock() - TRASH_DAYS * DAY_MS)),
    )
  const channel = (id: DrawingId) => `${accountId}/${id}`

  const liveRow = async (id: DrawingId): Promise<Row | undefined> =>
    (await db.select().from(drawing).where(live(id)))[0]

  const stored = async (id: DrawingId): Promise<Row> => {
    assertDrawingId(id)
    const row = await liveRow(id)
    if (row === undefined) throw notFound(id)
    return row
  }

  const load = async (id: DrawingId, key: string): Promise<DrawingFile> => {
    const bytes = await objects.get(key)
    if (bytes === null) throw new Error(`the object of ${id} is missing: ${key}`)
    const parsed = parseDrawing(new TextDecoder().decode(bytes))
    if (!parsed.ok) throw new WorkspaceError('invalid-file', `${id} does not parse`)
    return parsed.doc
  }

  /** Delivered on a microtask, and only to a listener still subscribed then. */
  const notify = (change: Change): void => {
    const set = listeners.get(channel(change.id))
    if (set === undefined) return
    for (const listener of set) {
      void Promise.resolve().then(() => (set.has(listener) ? listener(change) : undefined))
    }
  }

  /** Drops the revisions beyond the newest `HISTORY_KEPT`, with their objects and previews, as far as it gets. */
  const prune = async (id: DrawingId, uid: string): Promise<void> => {
    const all = await db
      .select()
      .from(revision)
      .where(eq(revision.drawingUid, uid))
      .orderBy(desc(revision.seq))
    const old = all.slice(HISTORY_KEPT)
    if (old.length === 0) return
    const dropped = await db
      .delete(revision)
      .where(
        and(
          eq(revision.drawingUid, uid),
          inArray(
            revision.seq,
            old.map((row) => row.seq),
          ),
        ),
      )
      .returning()
    const still = new Set(all.slice(0, HISTORY_KEPT).flatMap((row) => [row.rev, row.sceneHash]))
    const gone = new Set(
      dropped.flatMap((row) => [row.rev, row.sceneHash]).filter((name) => !still.has(name)),
    )
    const previews = await objects.list(await previewFolder(accountId, id))
    await discard(objects, [
      ...dropped.map((row) => row.objectKey),
      ...previews.map((object) => object.key).filter((key) => gone.has(previewName(key))),
    ])
  }

  const save = async (
    id: DrawingId,
    doc: DrawingFile,
    baseRev: Rev | null,
  ): Promise<SaveResult> => {
    assertDrawingId(id)
    const text = serialiseDrawing(doc)
    const rev = await revOf(text)

    const conflictOf = async (row: Row): Promise<SaveResult> => ({
      ok: false,
      conflict: { rev: row.rev, doc: await load(id, row.objectKey) },
    })
    const current = await liveRow(id)
    if (current === undefined && baseRev !== null) throw notFound(id)
    if (current !== undefined && current.rev !== baseRev) return conflictOf(current)
    if (current?.rev === rev) return { ok: true, rev }

    const bytes = new TextEncoder().encode(text)
    const replaced = current?.sizeBytes ?? null
    await assertQuota(db, accountId, bytes.length, replaced)

    const uid = current?.uid ?? randomUUID()
    const objectKey = drawingKey(accountId, uid)
    await objects.put(objectKey, bytes)

    const commit = () =>
      db.transaction(async (tx) => {
        // Saves of one account run one at a time from here, so no two can pass the quota together.
        await lockAccount(tx)
        await assertQuota(tx, accountId, bytes.length, replaced)
        const at = new Date(clock())
        const content = { rev, objectKey, sizeBytes: bytes.length, updatedAt: at }
        const written =
          current === undefined
            ? await tx
                .insert(drawing)
                .values({ uid, accountId, path: id, createdAt: at, ...content })
                .onConflictDoNothing()
                .returning({ uid: drawing.uid })
            : await tx
                .update(drawing)
                .set(content)
                .where(and(live(id), eq(drawing.uid, uid), eq(drawing.rev, current.rev)))
                .returning({ uid: drawing.uid })
        if (written.length === 0) return null
        // A drawing that returns to an earlier content has that revision once, as its newest.
        const again = await tx
          .delete(revision)
          .where(and(eq(revision.drawingUid, uid), eq(revision.rev, rev)))
          .returning({ objectKey: revision.objectKey })
        await tx.insert(revision).values({
          drawingUid: uid,
          rev,
          sceneHash: sceneHash(doc),
          objectKey,
          sizeBytes: bytes.length,
          createdAt: at,
        })
        return { superseded: again.map((row) => row.objectKey) }
      })

    let committed: Awaited<ReturnType<typeof commit>>
    try {
      committed = await commit()
    } catch (error) {
      // Only a refusal is known to have rolled back. After any other error the commit may have happened, and then
      // the row names the object: the sweep removes it if nothing does.
      if (error instanceof WorkspaceError) await discard(objects, [objectKey])
      throw error
    }
    if (committed === null) {
      await discard(objects, [objectKey])
      const now = await liveRow(id)
      // Gone, or back at the base rev since: decide again.
      return now === undefined || now.rev === baseRev ? save(id, doc, baseRev) : conflictOf(now)
    }
    await discard(objects, committed.superseded)
    // The save is done: a failed prune is made up by the next one.
    await prune(id, uid).catch((error: unknown) =>
      log.error('history prune failed', { error: withoutParameters(error) }),
    )
    notify({ id, rev })
    return { ok: true, rev }
  }

  const list = async (listOptions: { folder?: string; trash?: boolean } = {}): Promise<Listing> => {
    const under = listOptions.folder ?? ''
    if (under !== '') assertFolder(under)
    const inFolder = (path: string): boolean => under === '' || path.startsWith(`${under}/`)

    const rows = await db
      .select()
      .from(drawing)
      .where(and(owned, listOptions.trash ? kept() : isNull(drawing.trashedAt)))
    const entries: DrawingEntry[] = rows.map((row) => {
      const entry = {
        id: row.path,
        rev: row.rev,
        size: row.sizeBytes,
        updatedAt: row.updatedAt.toISOString(),
      }
      return row.trashedAt === null ? entry : { ...entry, trashedAt: row.trashedAt.toISOString() }
    })
    const paths = entries.flatMap((entry) => ancestors(entry.id))
    if (!listOptions.trash) {
      const made = await db.select().from(folder).where(eq(folder.accountId, accountId))
      for (const { path } of made) paths.push(...ancestors(path), path)
    }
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
    const row = await stored(id)
    return { doc: await load(id, row.objectKey), rev: row.rev }
  }

  const lockAccount = async (tx: Pick<Database['db'], 'execute'>): Promise<void> => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${accountId}, 0))`)
  }

  /** Writes a folder row unless it exists; a new one is refused past the cap. Under `lockAccount`. */
  const addFolder = async (
    tx: Pick<Database['db'], 'select' | 'insert'>,
    path: string,
  ): Promise<void> => {
    const [existing] = await tx
      .select()
      .from(folder)
      .where(and(eq(folder.accountId, accountId), eq(folder.path, path)))
    if (existing !== undefined) return
    await assertFolderRoom(tx, accountId)
    await tx.insert(folder).values({ accountId, path }).onConflictDoNothing()
  }

  const move = async (from: DrawingId, to: DrawingId): Promise<void> => {
    assertDrawingId(to)
    const row = await stored(from)
    if (from === to) return
    const parent = ancestors(to).at(-1)
    try {
      await db.transaction(async (tx) => {
        // The same lock and order as a save: it is taken before any row of the drawing is touched.
        if (parent !== undefined) await lockAccount(tx)
        const moved = await tx
          .update(drawing)
          .set({ path: to })
          .where(and(live(from), eq(drawing.uid, row.uid)))
          .returning({ uid: drawing.uid })
        if (moved.length === 0) throw notFound(from)
        if (parent !== undefined) await addFolder(tx, parent)
      })
    } catch (error) {
      if (isTaken(error)) throw new WorkspaceError('exists', `${to} already exists`)
      throw error
    }
    notify({ id: from, rev: null })
    notify({ id: to, rev: row.rev })
  }

  const mkdir = async (path: string): Promise<void> => {
    assertFolder(path)
    await db.transaction(async (tx) => {
      await lockAccount(tx)
      await addFolder(tx, path)
    })
  }

  const trash = async (id: DrawingId): Promise<void> => {
    assertDrawingId(id)
    const trashed = await db
      .update(drawing)
      .set({ trashedAt: new Date(clock()) })
      .where(live(id))
      .returning({ uid: drawing.uid })
    if (trashed.length === 0) throw notFound(id)
    notify({ id, rev: null })
  }

  const restore = async (id: DrawingId): Promise<DrawingId> => {
    assertDrawingId(id)
    const gone = () => new WorkspaceError('not-found', `no trashed drawing ${id}`)
    const [newest] = await db
      .select()
      .from(drawing)
      .where(and(owned, eq(drawing.path, id), kept()))
      .orderBy(desc(drawing.trashedAt), desc(drawing.updatedAt))
      .limit(1)
    if (newest === undefined) throw gone()
    try {
      const restored = await db
        .update(drawing)
        .set({ trashedAt: null })
        .where(and(eq(drawing.uid, newest.uid), isNotNull(drawing.trashedAt)))
        .returning({ uid: drawing.uid })
      if (restored.length === 0) throw gone()
    } catch (error) {
      if (isTaken(error)) throw new WorkspaceError('exists', `${id} already exists`)
      throw error
    }
    notify({ id, rev: newest.rev })
    return id
  }

  const history = async (
    id: DrawingId,
    historyOptions: { limit?: number } = {},
  ): Promise<RevisionEntry[]> => {
    const row = await stored(id)
    const found = await db
      .select()
      .from(revision)
      .where(eq(revision.drawingUid, row.uid))
      .orderBy(desc(revision.seq))
      .limit(historyOptions.limit ?? DEFAULT_HISTORY_LIMIT)
    return found.map((entry) => ({
      rev: entry.rev,
      at: entry.createdAt.toISOString(),
      size: entry.sizeBytes,
    }))
  }

  const readRevision = async (id: DrawingId, rev: Rev): Promise<DrawingFile> => {
    const row = await stored(id)
    const [found] = await db
      .select()
      .from(revision)
      .where(and(eq(revision.drawingUid, row.uid), eq(revision.rev, rev)))
    if (found === undefined) throw new WorkspaceError('not-found', `${id} has no revision ${rev}`)
    return load(id, found.objectKey)
  }

  const watch = (id: DrawingId, onChange: (change: Change) => void): (() => void) => {
    assertDrawingId(id)
    const key = channel(id)
    const set = listeners.get(key) ?? new Set()
    listeners.set(key, set)
    set.add(onChange)
    return () => {
      set.delete(onChange)
      if (set.size === 0 && listeners.get(key) === set) listeners.delete(key)
    }
  }

  return { list, read, save, move, mkdir, trash, restore, history, readRevision, watch }
}
