/**
 * The daily cleanup: drawings past their time in the trash, then every object older than a day that no revision
 * names, which a lost race, a failed request or a purged drawing left. The age keeps a save that is still on its way
 * from losing the object it just wrote.
 */
import type { Log } from 'basalt-server/telemetry'
import { startJob } from 'basalt-server/job'
import type { Job } from 'basalt-server/job'
import { revOf } from 'basalt-ui-draw/core'
import { and, eq, inArray, isNotNull, lte } from 'drizzle-orm'
import { withoutParameters } from '../db/client.ts'
import type { Database } from '../db/client.ts'
import { drawing, revision } from '../db/store-schema.ts'
import { DRAWINGS, PREVIEWS, deleteAll, previewName } from './keys.ts'
import type { ObjectStore } from './object-store.ts'
import { DAY_MS, TRASH_DAYS } from './server-workspace.ts'

/** 03:10 UTC */
const SCHEDULE = '10 3 * * *'
const QUERY_BATCH = 500

export type SweepDeps = {
  readonly db: Database['db']
  readonly objects: ObjectStore
  /** Epoch milliseconds */
  readonly clock: () => number
}

export type Swept = {
  readonly drawings: number
  readonly objects: number
  readonly previews: number
}

export async function sweep(deps: SweepDeps): Promise<Swept> {
  const { db, objects, clock } = deps
  const now = clock()

  // Read before the purge, which may remove the last row: its objects still go.
  const [anyRevision] = await db.select({ rev: revision.rev }).from(revision).limit(1)

  // Their revision rows go with them, which leaves their objects to the pass below.
  const purged = await db
    .delete(drawing)
    .where(
      and(
        isNotNull(drawing.trashedAt),
        lte(drawing.trashedAt, new Date(now - TRASH_DAYS * DAY_MS)),
      ),
    )
    .returning({ uid: drawing.uid })

  const settled = async (prefix: string) =>
    (await objects.list(prefix))
      .filter((object) => object.modifiedAt < now - DAY_MS)
      .map((object) => object.key)

  const scenes = await settled(DRAWINGS)
  const previews = await settled(PREVIEWS)
  // An empty or recreated schema names nothing, which would read as every object being an orphan.
  if (anyRevision === undefined && scenes.length + previews.length > 0) {
    throw new Error('the revision table has no row but the bucket has objects: nothing deleted')
  }
  const named = new Set<string>()
  for (let index = 0; index < scenes.length; index += QUERY_BATCH) {
    const rows = await db
      .select({ objectKey: revision.objectKey })
      .from(revision)
      .where(inArray(revision.objectKey, scenes.slice(index, index + QUERY_BATCH)))
    for (const row of rows) named.add(row.objectKey)
  }
  const orphans = scenes.filter((key) => !named.has(key))
  await deleteAll(objects, orphans)

  const byAccount = Map.groupBy(previews, (key) => key.split('/')[1] ?? '')
  const stale: string[] = []
  for (const [accountId, keys] of byAccount) {
    const rows = await db
      .select({ path: drawing.path, rev: revision.rev, sceneHash: revision.sceneHash })
      .from(revision)
      .innerJoin(drawing, eq(drawing.uid, revision.drawingUid))
      .where(eq(drawing.accountId, accountId))
    const live = new Set<string>()
    for (const row of rows) {
      const folder = await revOf(row.path)
      live.add(`${folder}/${row.rev}`).add(`${folder}/${row.sceneHash}`)
    }
    stale.push(...keys.filter((key) => !live.has(`${key.split('/')[2]}/${previewName(key)}`)))
  }
  await deleteAll(objects, stale)

  return { drawings: purged.length, objects: orphans.length, previews: stale.length }
}

export function startSweep(deps: SweepDeps, log: Pick<Log, 'info' | 'error'>): Job {
  return startJob({
    name: 'draw-sweep',
    schedule: SCHEDULE,
    run: async () => {
      const swept = await sweep(deps)
      log.info(
        `sweep: purged ${swept.drawings} trashed drawings, deleted ${swept.objects} objects and ${swept.previews} previews`,
      )
    },
    report: (error) => log.error('sweep failed', { error: withoutParameters(error) }),
  })
}
