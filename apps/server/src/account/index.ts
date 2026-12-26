/**
 * The signed-in account's own routes (session only, `guard.ts`) and what deleting an account removes.
 */
import { Problem } from 'basalt-server/elysia'
import { Elysia, t } from 'elysia'
import { userOf } from '../auth/guard.ts'
import type { Database } from '../db/client.ts'
import { purgeShares } from '../share/service.ts'
import type { ObjectStore } from '../store/object-store.ts'
import { purgeAccount as purgeStore } from '../store/quota.ts'
import type { Usage } from '../store/quota.ts'
import { purgeAccount as purgeTokens } from '../tokens/service.ts'

type AccountStore = { readonly db: Database['db']; readonly objects: ObjectStore }

/** Removes everything the account owns besides its sign-in rows; a throw keeps the account. */
export async function purgeAccount(store: AccountStore, accountId: string): Promise<void> {
  await purgeStore(store, accountId)
  await purgeTokens(store.db, accountId)
  await purgeShares(store, accountId)
}

const AccountUsage = t.Object({
  drawings: t.Number(),
  bytes: t.Number(),
  limits: t.Object({ drawings: t.Number(), bytes: t.Number(), drawingBytes: t.Number() }),
})

export function accountRoutes(usageOf: (accountId: string) => Promise<Usage>) {
  return new Elysia().get(
    '/api/account/usage',
    {
      detail: { tags: ['account'], summary: 'What the account keeps, and its limits' },
      response: { 200: AccountUsage, 401: Problem, 403: Problem },
    },
    ({ request }) => {
      const user = userOf(request)
      // The guard answered every request without a user.
      if (!user) throw new Error('the account routes are not behind the session guard')
      return usageOf(user.id)
    },
  )
}
