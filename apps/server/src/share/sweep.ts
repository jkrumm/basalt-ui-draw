/**
 * The daily removal of published objects no live link names: what a publish left behind, and the snapshot of a link
 * revoked in the database by hand. Only objects older than a day, so a publish under way keeps its own.
 */
import { startJob } from 'basalt-server/job'
import type { Job } from 'basalt-server/job'
import type { Log } from 'basalt-server/telemetry'
import { and, inArray, isNull } from 'drizzle-orm'
import { withoutParameters } from '../db/client.ts'
import { share } from '../db/share-schema.ts'
import { deleteAll } from '../store/keys.ts'
import { DAY_MS } from '../store/server-workspace.ts'
import { SHARES } from './service.ts'
import type { ShareDeps } from './service.ts'

/** 03:20 UTC */
const SCHEDULE = '20 3 * * *'
const QUERY_BATCH = 500

/** The number of objects removed. */
export async function sweepShares(deps: ShareDeps): Promise<number> {
  const { db, objects, clock } = deps
  const settled = (await objects.list(SHARES))
    .filter((object) => object.modifiedAt < clock() - DAY_MS)
    .map((object) => object.key)
  // Revoked links count: only an empty or recreated schema has no row at all.
  if (settled.length > 0 && (await db.select({ id: share.id }).from(share).limit(1)).length === 0) {
    throw new Error('the share table has no row but the bucket has objects: nothing deleted')
  }
  const named = new Set<string>()
  for (let index = 0; index < settled.length; index += QUERY_BATCH) {
    const rows = await db
      .select({ objectKey: share.objectKey })
      .from(share)
      .where(
        and(
          inArray(share.objectKey, settled.slice(index, index + QUERY_BATCH)),
          isNull(share.revokedAt),
        ),
      )
    for (const row of rows) named.add(row.objectKey)
  }
  const orphans = settled.filter((key) => !named.has(key))
  await deleteAll(objects, orphans)
  return orphans.length
}

export function startShareSweep(deps: ShareDeps, log: Pick<Log, 'info' | 'error'>): Job {
  return startJob({
    name: 'draw-share-sweep',
    schedule: SCHEDULE,
    run: async () => {
      const removed = await sweepShares(deps)
      log.info(`share sweep: deleted ${removed} objects`)
    },
    report: (error) => log.error('share sweep failed', { error: withoutParameters(error) }),
  })
}
