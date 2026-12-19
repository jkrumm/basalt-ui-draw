/**
 * The drawings of hosted mode in the schema `basalt_ui_draw`: a row per drawing, which a save compares and sets on
 * its rev, and a row per revision naming its immutable object. After a change run `bunx drizzle-kit generate` in
 * apps/server.
 */
import { sql } from 'drizzle-orm'
import {
  bigint,
  index,
  integer,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

const storeSchema = pgSchema('basalt_ui_draw')

const at = (name: string) => timestamp(name, { withTimezone: true })

export const drawing = storeSchema.table(
  'drawing',
  {
    uid: uuid('uid').primaryKey(),
    /** No foreign key: the store purges an account's rows itself, with the objects they name. */
    accountId: text('account_id').notNull(),
    /** The Workspace id, `folder/name.excalidraw` */
    path: text('path').notNull(),
    /** `revOf` of the serialised drawing */
    rev: text('rev').notNull(),
    objectKey: text('object_key').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    trashedAt: at('trashed_at'),
    createdAt: at('created_at').notNull(),
    updatedAt: at('updated_at').notNull(),
  },
  (table) => [
    index('drawing_account_id_idx').on(table.accountId),
    // Live drawings only: one path may sit in the trash several times.
    uniqueIndex('drawing_live_path_idx')
      .on(table.accountId, table.path)
      .where(sql`${table.trashedAt} is null`),
  ],
)

/** What `mkdir` writes; a folder with a drawing in it needs no row. */
export const folder = storeSchema.table(
  'folder',
  { accountId: text('account_id').notNull(), path: text('path').notNull() },
  (table) => [primaryKey({ columns: [table.accountId, table.path] })],
)

export const revision = storeSchema.table(
  'revision',
  {
    drawingUid: uuid('drawing_uid')
      .notNull()
      .references(() => drawing.uid, { onDelete: 'cascade' }),
    rev: text('rev').notNull(),
    /** `sceneHash` of the drawing, the other key a client may store its preview under */
    sceneHash: text('scene_hash').notNull(),
    objectKey: text('object_key').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    createdAt: at('created_at').notNull(),
    /** The order of the saves, which two saves in one clock tick still have */
    seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
  },
  (table) => [primaryKey({ columns: [table.drawingUid, table.rev] })],
)
