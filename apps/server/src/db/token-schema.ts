/**
 * The personal access tokens of hosted mode in the schema `basalt_ui_draw`: only the hash of a secret is kept. After a
 * change run `bunx drizzle-kit generate` in apps/server.
 */
import { sql } from 'drizzle-orm'
import { check, index, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core'

const tokenSchema = pgSchema('basalt_ui_draw')

const at = (name: string) => timestamp(name, { withTimezone: true })

export const accessToken = tokenSchema.table(
  'access_token',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** No foreign key: the tokens are removed by their own purger. */
    accountId: text('account_id').notNull(),
    name: text('name').notNull(),
    /** The first characters of the secret, to tell tokens apart */
    prefix: text('prefix').notNull(),
    hash: text('hash').notNull().unique(),
    scope: text('scope', { enum: ['read', 'write'] }).notNull(),
    createdAt: at('created_at').notNull(),
    lastUsedAt: at('last_used_at'),
    revokedAt: at('revoked_at'),
  },
  (table) => [
    index('access_token_account_id_idx').on(table.accountId),
    check('access_token_scope_check', sql`${table.scope} in ('read', 'write')`),
  ],
)
