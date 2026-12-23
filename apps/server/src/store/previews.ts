/**
 * The previews of one account in the object store, a folder per drawing id. A put is refused unless a revision of the
 * drawing has that rev or scene hash, so the revisions kept (`HISTORY_KEPT` per drawing) bound them; the prune of a
 * revision and the sweep remove the ones no revision names.
 */
import { PREVIEW_TYPES, WorkspaceError, assertDrawingId } from 'basalt-ui-draw/core'
import type { PreviewStore } from 'basalt-ui-draw/core'
import { MAX_PREVIEW_BYTES } from 'basalt-ui-draw/elysia'
import { and, eq, or } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { drawing, revision } from '../db/store-schema.ts'
import { previewFolder, previewSuffix } from './keys.ts'
import type { ObjectStore } from './object-store.ts'

/** Every object a scene's preview can be. A scene keeps one of them. */
const VARIANTS = ([2, 1] as const).flatMap((format) =>
  PREVIEW_TYPES.map((type) => ({ type, format })),
)

/** A rev or a scene hash. */
const NAME_RE = /^[0-9a-f]{1,64}$/

export function createServerPreviews(options: {
  readonly db: Database['db']
  readonly objects: ObjectStore
  readonly accountId: string
}): PreviewStore {
  const { db, objects, accountId } = options
  const keyOf = async (id: string, name: string, suffix: string) =>
    `${await previewFolder(accountId, id)}${name}${suffix}`

  return {
    async get(id, scene) {
      assertDrawingId(id)
      if (!NAME_RE.test(scene)) return null
      for (const { type, format } of VARIANTS) {
        const bytes = await objects.get(await keyOf(id, scene, previewSuffix(type, format)))
        if (bytes !== null) return { type, bytes, ...(format === 2 && { format }) }
      }
      return null
    },
    async put(id, scene, type, bytes, format = 1) {
      assertDrawingId(id)
      if (!NAME_RE.test(scene)) throw new TypeError('a preview is named by a lowercase hex hash')
      if (!PREVIEW_TYPES.includes(type)) throw new TypeError('not a preview type')
      if (bytes.byteLength > MAX_PREVIEW_BYTES) {
        throw new WorkspaceError(
          'quota',
          `a preview is at most ${MAX_PREVIEW_BYTES} bytes: this one is ${bytes.byteLength} bytes`,
        )
      }
      const [named] = await db
        .select({ rev: revision.rev })
        .from(revision)
        .innerJoin(drawing, eq(drawing.uid, revision.drawingUid))
        .where(
          and(
            eq(drawing.accountId, accountId),
            eq(drawing.path, id),
            or(eq(revision.rev, scene), eq(revision.sceneHash, scene)),
          ),
        )
        .limit(1)
      if (named === undefined) {
        throw new WorkspaceError('not-found', `${id} has no revision or scene ${scene}`)
      }
      const suffix = previewSuffix(type, format)
      await objects.put(await keyOf(id, scene, suffix), bytes)
      // One scene has one picture: another variant's object would win or lose by lookup order.
      for (const other of VARIANTS.map((variant) => previewSuffix(variant.type, variant.format))) {
        if (other !== suffix) await objects.delete(await keyOf(id, scene, other))
      }
    },
  }
}
