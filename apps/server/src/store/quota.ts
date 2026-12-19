/**
 * What one account may keep, what it keeps, and its removal. Bytes and drawings are those of every row of the
 * account, the trashed ones until they are purged; history is pruned and previews are swept, so neither counts. A
 * preview is only stored for a revision that exists, so the history bounds them.
 */
import { WorkspaceError } from 'basalt-ui-draw/core'
import { count, eq, inArray, sum } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { drawing, folder, revision } from '../db/store-schema.ts'
import { deleteAll, drawingsOf, previewsOf } from './keys.ts'
import type { ObjectStore } from './object-store.ts'

export const MAX_DRAWINGS = 200
/** Folder rows an account keeps: `mkdir` and a move into a folder write one; a folder a drawing was saved into needs none. */
export const MAX_FOLDERS = 500
export const MAX_ACCOUNT_BYTES = 100 * 1024 * 1024
export const MAX_DRAWING_BYTES = 5 * 1024 * 1024

export type Usage = {
  readonly drawings: number
  readonly bytes: number
  readonly limits: {
    readonly drawings: number
    readonly bytes: number
    readonly drawingBytes: number
  }
}

/** The pool or one of its transactions. */
export type Querier = Pick<Database['db'], 'select'>

export async function usage(db: Querier, accountId: string): Promise<Usage> {
  const [row] = await db
    .select({ drawings: count(), bytes: sum(drawing.sizeBytes) })
    .from(drawing)
    .where(eq(drawing.accountId, accountId))
  return {
    drawings: row?.drawings ?? 0,
    bytes: Number(row?.bytes ?? 0),
    limits: { drawings: MAX_DRAWINGS, bytes: MAX_ACCOUNT_BYTES, drawingBytes: MAX_DRAWING_BYTES },
  }
}

const over = (message: string) => new WorkspaceError('quota', message)

/** Throws `quota` when a save of `size` bytes, replacing `replaced` bytes (`null` for a new drawing), breaks a limit. */
export async function assertQuota(
  db: Querier,
  accountId: string,
  size: number,
  replaced: number | null,
): Promise<void> {
  if (size > MAX_DRAWING_BYTES) {
    throw over(`one drawing is at most ${MAX_DRAWING_BYTES} bytes: this one is ${size} bytes`)
  }
  const used = await usage(db, accountId)
  if (replaced === null && used.drawings >= MAX_DRAWINGS) {
    throw over(
      `an account keeps at most ${MAX_DRAWINGS} drawings, the trash included: it has ${used.drawings}`,
    )
  }
  const grown = size - (replaced ?? 0)
  // A save that shrinks a drawing is never refused for the account's bytes.
  if (grown > 0 && used.bytes + grown > MAX_ACCOUNT_BYTES) {
    throw over(
      `an account keeps at most ${MAX_ACCOUNT_BYTES} bytes, the trash included: it uses ${used.bytes} and this save adds ${grown}`,
    )
  }
}

/** Throws `quota` when the account has no room for one more folder row. Call it under the account's advisory lock. */
export async function assertFolderRoom(db: Querier, accountId: string): Promise<void> {
  const [row] = await db
    .select({ folders: count() })
    .from(folder)
    .where(eq(folder.accountId, accountId))
  const folders = row?.folders ?? 0
  if (folders >= MAX_FOLDERS) {
    throw over(
      `an account keeps at most ${MAX_FOLDERS} folder rows (made by mkdir or a move): it has ${folders}`,
    )
  }
}

/** Removes every object and row of the account. Safe to run again after a failure. */
export async function purgeAccount(
  deps: { readonly db: Database['db']; readonly objects: ObjectStore },
  accountId: string,
): Promise<void> {
  const { db, objects } = deps
  for (const prefix of [drawingsOf(accountId), previewsOf(accountId)]) {
    const found = await objects.list(prefix)
    await deleteAll(
      objects,
      found.map((object) => object.key),
    )
  }
  await db.transaction(async (tx) => {
    const owned = tx
      .select({ uid: drawing.uid })
      .from(drawing)
      .where(eq(drawing.accountId, accountId))
    await tx.delete(revision).where(inArray(revision.drawingUid, owned))
    await tx.delete(drawing).where(eq(drawing.accountId, accountId))
    await tx.delete(folder).where(eq(folder.accountId, accountId))
  })
}
