/**
 * Hosted mode: GitHub accounts and the rows of their drawings in Postgres, the scenes, previews and published
 * snapshots in the bucket, and the daily sweeps.
 */
import { problemResponse } from 'basalt-server/elysia'
import type { Lifecycle } from 'basalt-server/lifecycle'
import type { Log } from 'basalt-server/telemetry'
import { accountPurgers } from '../account/index.ts'
import { purgeAccount, registerPurger } from '../account/purge.ts'
import { userOf } from '../auth/guard.ts'
import { createAllowlist, createAuth } from '../auth/service.ts'
import type { HostedEnv } from '../core/env.ts'
import { createDatabase } from '../db/client.ts'
import type { HostedAppDeps } from '../http/app.ts'
import { createShareService } from '../share/service.ts'
import { startShareSweep } from '../share/sweep.ts'
import { createS3ObjectStore } from '../store/object-store.ts'
import { createServerPreviews } from '../store/previews.ts'
import { usage } from '../store/quota.ts'
import { createServerWorkspace } from '../store/server-workspace.ts'
import { startSweep } from '../store/sweep.ts'
import { createTokenService } from '../tokens/service.ts'

export type HostedMode = Pick<
  HostedAppDeps,
  | 'auth'
  | 'isAllowed'
  | 'origin'
  | 'signup'
  | 'edgeSecret'
  | 'tokens'
  | 'usageOf'
  | 'legal'
  | 'workspaceFor'
  | 'previewsFor'
  | 'shares'
  | 'log'
> & {
  /** Waits for a run under way; before `close` in the drain */
  stopSchedules(): Promise<void>
  close(): Promise<void>
}

/** Whose drawings a request sees. The guard lets no request to a drawing route through without a user. */
function accountOf(request: Request): string {
  const user = userOf(request)
  if (user !== undefined) return user.id
  throw problemResponse({
    status: 401,
    type: 'unauthorized',
    title: 'Unauthorized',
    detail: 'Sign in with GitHub.',
  })
}

export async function bootHosted(
  env: HostedEnv,
  lifecycle: Lifecycle,
  log: Log,
): Promise<HostedMode> {
  const database = createDatabase(env.databaseUrl, env.databasePoolMax)
  await lifecycle.boot('migrations', () => database.migrate())
  if (env.signupMode === 'allowlist' && env.signupAllowlist.length === 0) {
    log.warn('SIGNUP_ALLOWLIST is empty: nobody can sign in')
  }
  const objects = createS3ObjectStore(env.s3)
  const store = { db: database.db, objects }
  for (const purger of accountPurgers(store)) registerPurger(purger)
  const isAllowed = createAllowlist(env.signupMode, env.signupAllowlist)
  const auth = createAuth({
    db: database.db,
    baseUrl: env.authUrl,
    secret: env.authSecret,
    githubClientId: env.githubClientId,
    githubClientSecret: env.githubClientSecret,
    isAllowed,
    trustedProxyHeaders: env.trustedProxyHeaders,
    trustedProxies: env.trustedProxies,
    purgeAccount,
    log,
  })
  // A wrong option fails the boot, not the first sign-in.
  await lifecycle.boot('auth', () => auth.$context)
  const sweeping = await lifecycle.boot('schedules', () => [
    startSweep({ ...store, clock: Date.now }, log),
    startShareSweep({ ...store, clock: Date.now }, log),
  ])
  return {
    auth,
    isAllowed,
    origin: env.authUrl,
    signup: env.signupMode,
    edgeSecret: env.edgeSecret,
    tokens: createTokenService({ db: database.db, clock: Date.now }),
    usageOf: (accountId) => usage(database.db, accountId),
    legal: env.legal,
    shares: createShareService({ ...store, clock: Date.now }),
    log,
    workspaceFor: (request) =>
      createServerWorkspace({ ...store, accountId: accountOf(request), clock: Date.now, log }),
    previewsFor: (request) =>
      createServerPreviews({ db: database.db, objects, accountId: accountOf(request) }),
    stopSchedules: async () => {
      await Promise.all(sweeping.map((job) => job.stop()))
    },
    close: () => database.close(),
  }
}
