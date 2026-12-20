/**
 * The published snapshots of hosted mode in the schema `basalt_ui_draw`: a row per link and a row per report of one.
 * No client address is kept. After a change run `bunx drizzle-kit generate` in apps/server.
 */
import { sql } from 'drizzle-orm'
import { index, integer, pgSchema, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'

const shareSchema = pgSchema('basalt_ui_draw')

const at = (name: string) => timestamp(name, { withTimezone: true })

export const share = shareSchema.table(
  'share',
  {
    /** 128 random bits in base64url, the whole secret of the link */
    id: text('id').primaryKey(),
    /** The Workspace id at publish time: a later move leaves this link on the old path */
    drawingId: text('drawing_id').notNull(),
    /** No foreign key: the shares are removed by their own purger. */
    accountId: text('account_id').notNull(),
    objectKey: text('object_key').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    createdAt: at('created_at').notNull(),
    updatedAt: at('updated_at').notNull(),
    revokedAt: at('revoked_at'),
  },
  (table) => [
    index('share_account_id_idx').on(table.accountId),
    // One live link a drawing of an account.
    uniqueIndex('share_live_drawing_idx')
      .on(table.accountId, table.drawingId)
      .where(sql`${table.revokedAt} is null`),
  ],
)

export const shareReport = shareSchema.table(
  'share_report',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shareId: text('share_id')
      .notNull()
      .references(() => share.id, { onDelete: 'cascade' }),
    reason: text('reason').notNull(),
    createdAt: at('created_at').notNull(),
  },
  (table) => [index('share_report_share_id_idx').on(table.shareId)],
)
