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
import { PREVIEW_EXTENSION, previewFolder } from './keys.ts'
import type { ObjectStore } from './object-store.ts'

/** A rev or a scene hash. */
const NAME_RE = /^[0-9a-f]{1,64}$/

export function createServerPreviews(options: {
  readonly db: Database['db']
  readonly objects: ObjectStore
  readonly accountId: string
}): PreviewStore {
  const { db, objects, accountId } = options
  const keyOf = async (id: string, name: string, extension: string) =>
    `${await previewFolder(accountId, id)}${name}.${extension}`

  return {
    async get(id, scene) {
      assertDrawingId(id)
      if (!NAME_RE.test(scene)) return null
      for (const type of PREVIEW_TYPES) {
        const bytes = await objects.get(await keyOf(id, scene, PREVIEW_EXTENSION[type]))
        if (bytes !== null) return { type, bytes }
      }
      return null
    },
    async put(id, scene, type, bytes) {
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
      await objects.put(await keyOf(id, scene, PREVIEW_EXTENSION[type]), bytes)
      // One scene has one picture: the other type's object would win or lose by lookup order.
      for (const other of PREVIEW_TYPES.filter((candidate) => candidate !== type)) {
        await objects.delete(await keyOf(id, scene, PREVIEW_EXTENSION[other]))
      }
    },
  }
}
