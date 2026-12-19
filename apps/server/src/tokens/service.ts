/**
 * Personal access tokens: a secret that stands for its account on the API until it is revoked. The secret is 256
 * random bits, so a plain sha-256 of it is all that is stored and the hash is what a request is looked up by.
 */
import { and, desc, eq, isNull, sql } from 'drizzle-orm'
import { createHash, randomBytes } from 'node:crypto'
import { user } from '../db/auth-schema.ts'
import type { Database } from '../db/client.ts'
import { accessToken } from '../db/token-schema.ts'

export const TOKEN_PREFIX = 'bud_'
/** Live tokens per account */
export const MAX_TOKENS = 20
/** A token's last use is written at most this often */
export const TOUCH_MS = 60_000
const SECRET_BYTES = 32
const SHOWN_PREFIX = 8

export type Scope = 'read' | 'write'

const hashOf = (secret: string) => createHash('sha256').update(secret).digest('hex')

export type TokenServiceOptions = {
  readonly db: Database['db']
  /** Epoch milliseconds */
  readonly clock: () => number
}

export function createTokenService({ db, clock }: TokenServiceOptions) {
  const liveOf = (accountId: string) =>
    and(eq(accessToken.accountId, accountId), isNull(accessToken.revokedAt))

  /** The new token with its secret, which nothing can show again; `null` at the limit. */
  const create = (accountId: string, input: { name: string; scope: Scope }) =>
    db.transaction(async (tx) => {
      // Creations of one account run one at a time, so no two can pass the limit together.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${accountId}, 1))`)
      if ((await tx.$count(accessToken, liveOf(accountId))) >= MAX_TOKENS) return null
      const token = `${TOKEN_PREFIX}${randomBytes(SECRET_BYTES).toString('base64url')}`
      const row = {
        accountId,
        name: input.name,
        scope: input.scope,
        prefix: token.slice(0, SHOWN_PREFIX),
      }
      const [made] = await tx
        .insert(accessToken)
        .values({ ...row, hash: hashOf(token), createdAt: new Date(clock()) })
        .returning({ id: accessToken.id })
      if (made === undefined) throw new Error('the token row was not written')
      return { id: made.id, name: row.name, scope: row.scope, prefix: row.prefix, token }
    })

  /** The live tokens, newest first. */
  const list = async (accountId: string) => {
    const rows = await db
      .select()
      .from(accessToken)
      .where(liveOf(accountId))
      .orderBy(desc(accessToken.createdAt))
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      prefix: row.prefix,
      scope: row.scope,
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    }))
  }

  /** `false` when the account has no such token. Revoking twice keeps the first time. */
  const revoke = async (accountId: string, id: string): Promise<boolean> => {
    const found = await db
      .update(accessToken)
      .set({
        revokedAt: sql`coalesce(${accessToken.revokedAt}, ${new Date(clock()).toISOString()})`,
      })
      .where(and(eq(accessToken.accountId, accountId), eq(accessToken.id, id)))
      .returning({ id: accessToken.id })
    return found.length > 0
  }

  /** Whom a secret stands for, and what it may do; `null` when unknown or revoked. */
  const resolve = async (secret: string) => {
    const [found] = await db
      .select({
        id: accessToken.id,
        scope: accessToken.scope,
        lastUsedAt: accessToken.lastUsedAt,
        user: { id: user.id, login: user.githubLogin, name: user.name, image: user.image },
      })
      .from(accessToken)
      .innerJoin(user, eq(user.id, accessToken.accountId))
      .where(and(eq(accessToken.hash, hashOf(secret)), isNull(accessToken.revokedAt)))
    if (found === undefined) return null
    const now = clock()
    if (found.lastUsedAt === null || now - found.lastUsedAt.getTime() >= TOUCH_MS) {
      await db
        .update(accessToken)
        .set({ lastUsedAt: new Date(now) })
        .where(eq(accessToken.id, found.id))
    }
    return { scope: found.scope, user: found.user }
  }

  return { create, list, revoke, resolve }
}

export type TokenService = ReturnType<typeof createTokenService>

/** Removes every token of the account, the revoked ones too. */
export async function purgeAccount(db: Database['db'], accountId: string): Promise<void> {
  await db.delete(accessToken).where(eq(accessToken.accountId, accountId))
}
