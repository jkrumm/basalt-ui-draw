/**
 * Publishing a drawing as an unlisted read-only snapshot. The snapshot is its own object under `shares/`, so the
 * drawing's history and the store's sweep never touch it. The row decides: an object no live row names is the share
 * sweep's to remove.
 */
import { serialiseDrawing } from 'basalt-ui-draw/core'
import type { DrawingId, Workspace } from 'basalt-ui-draw/core'
import { and, asc, count, eq, isNull, sql } from 'drizzle-orm'
import { randomBytes } from 'node:crypto'
import type { Database } from '../db/client.ts'
import { share, shareReport } from '../db/share-schema.ts'
import { deleteAll, discard } from '../store/keys.ts'
import type { ObjectStore } from '../store/object-store.ts'
import { publicScene } from './scene.ts'

export const SHARES = 'shares/'
export const MAX_SHARES = 50
export const MAX_REPORTS = 20
/** 16 bytes in base64url */
export const SHARE_ID = /^[A-Za-z0-9_-]{22}$/

export type Share = {
  readonly id: string
  readonly drawingId: DrawingId
  readonly createdAt: string
  readonly updatedAt: string
}

/** A published scene and the name its drawing had at publish time. */
export type Snapshot = { readonly bytes: Uint8Array; readonly drawingId: DrawingId }

export type ShareDeps = {
  readonly db: Database['db']
  readonly objects: ObjectStore
  /** Epoch milliseconds */
  readonly clock: () => number
}

export type ShareService = {
  /**
   * Publishes the drawing as it is now; a drawing with a live link keeps it. `null` when the account has no room for
   * another link.
   */
  publish(accountId: string, workspace: Workspace, drawingId: DrawingId): Promise<Share | null>
  /** The live links of an account, oldest first */
  list(accountId: string): Promise<Share[]>
  /** `false` when the account has no such live link */
  revoke(accountId: string, id: string): Promise<boolean>
  /** `null` alike for a malformed, an unknown and a revoked id */
  read(id: string): Promise<Snapshot | null>
  /** `null` for no live link; `stored` is false once a link has its `MAX_REPORTS` */
  report(id: string, reason: string): Promise<{ readonly stored: boolean } | null>
}

const shareOf = (row: typeof share.$inferSelect): Share => ({
  id: row.id,
  drawingId: row.drawingId,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
})

export function createShareService(deps: ShareDeps): ShareService {
  const { db, objects, clock } = deps

  const liveOf = (accountId: string) => and(eq(share.accountId, accountId), isNull(share.revokedAt))
  const liveId = (id: string) => and(eq(share.id, id), isNull(share.revokedAt))
  const liveRow = async (id: string) =>
    SHARE_ID.test(id) ? (await db.select().from(share).where(liveId(id)))[0] : undefined

  const publish: ShareService['publish'] = async (accountId, workspace, drawingId) => {
    const { doc } = await workspace.read(drawingId)
    const bytes = new TextEncoder().encode(serialiseDrawing(publicScene(doc)))
    const ofDrawing = and(liveOf(accountId), eq(share.drawingId, drawingId))

    const [existing] = await db.select().from(share).where(ofDrawing)
    const id = existing?.id ?? randomBytes(16).toString('base64url')
    const objectKey = `${SHARES}${id}/${randomBytes(4).toString('hex')}.excalidraw`
    await objects.put(objectKey, bytes)

    // A commit that fails after it happened leaves a row naming the object, so only a decided refusal deletes it.
    const outcome = await db.transaction(async (tx) => {
      // One publish of an account at a time, so no two can pass the cap or make two links of one drawing.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${accountId}, 0))`)
      const at = new Date(clock())
      const content = { objectKey, sizeBytes: bytes.length, updatedAt: at }
      const [current] = await tx.select().from(share).where(ofDrawing).for('update')
      // A link was made or revoked while the object was written: its key is not under this link's id.
      if (current?.id !== existing?.id) return 'moved' as const
      if (current !== undefined) {
        await tx.update(share).set(content).where(eq(share.id, current.id))
        return { row: { ...current, ...content }, replaced: current.objectKey }
      }
      const [held] = await tx.select({ n: count() }).from(share).where(liveOf(accountId))
      if ((held?.n ?? 0) >= MAX_SHARES) return 'full' as const
      const [made] = await tx
        .insert(share)
        .values({ id, accountId, drawingId, createdAt: at, ...content })
        .returning()
      if (made === undefined) throw new Error('the insert of a share returned no row')
      return { row: made, replaced: null }
    })

    if (typeof outcome === 'string') {
      await discard(objects, [objectKey])
      return outcome === 'full' ? null : publish(accountId, workspace, drawingId)
    }
    if (outcome.replaced !== null) await discard(objects, [outcome.replaced])
    return shareOf(outcome.row)
  }

  return {
    publish,
    async list(accountId) {
      const rows = await db
        .select()
        .from(share)
        .where(liveOf(accountId))
        .orderBy(asc(share.createdAt), asc(share.id))
      return rows.map(shareOf)
    },
    async revoke(accountId, id) {
      const [revoked] = await db
        .update(share)
        .set({ revokedAt: new Date(clock()) })
        .where(and(liveOf(accountId), eq(share.id, id)))
        .returning({ objectKey: share.objectKey })
      if (revoked === undefined) return false
      // The link is dead from the row; an object left behind is the sweep's.
      await discard(objects, [revoked.objectKey])
      return true
    },
    async read(id) {
      const row = await liveRow(id)
      if (row === undefined) return null
      const bytes = await objects.get(row.objectKey)
      if (bytes !== null) return { bytes, drawingId: row.drawingId }
      // Replaced or revoked between the two reads: read the row once more.
      const now = await liveRow(id)
      if (now === undefined) return null
      const again = await objects.get(now.objectKey)
      if (again === null) throw new Error(`the object of a share is missing: ${now.objectKey}`)
      return { bytes: again, drawingId: now.drawingId }
    },
    async report(id, reason) {
      if (!SHARE_ID.test(id)) return null
      return db.transaction(async (tx) => {
        // Reports of one link are counted one at a time.
        const [row] = await tx.select({ id: share.id }).from(share).where(liveId(id)).for('update')
        if (row === undefined) return null
        const [held] = await tx
          .select({ n: count() })
          .from(shareReport)
          .where(eq(shareReport.shareId, id))
        if ((held?.n ?? 0) >= MAX_REPORTS) return { stored: false }
        await tx.insert(shareReport).values({ shareId: id, reason, createdAt: new Date(clock()) })
        return { stored: true }
      })
    },
  }
}

/** Removes an account's published objects, its links and their reports. Safe to run again after a failure. */
export async function purgeShares(
  deps: Pick<ShareDeps, 'db' | 'objects'>,
  accountId: string,
): Promise<void> {
  const rows = await deps.db
    .select({ id: share.id })
    .from(share)
    .where(eq(share.accountId, accountId))
  for (const { id } of rows) {
    const left = await deps.objects.list(`${SHARES}${id}/`)
    await deleteAll(
      deps.objects,
      left.map((object) => object.key),
    )
  }
  await deps.db.delete(share).where(eq(share.accountId, accountId))
}
