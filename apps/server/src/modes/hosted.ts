/**
 * Hosted mode: GitHub accounts in Postgres. The store of the drawings is a later step of the plan; until then the
 * drawing routes answer a signed-in user with 501.
 */
import { problemResponse } from 'basalt-server/elysia'
import type { Lifecycle } from 'basalt-server/lifecycle'
import type { Log } from 'basalt-server/telemetry'
import { purgeAccount } from '../account/purge.ts'
import { createAllowlist, createAuth } from '../auth/service.ts'
import type { HostedEnv } from '../core/env.ts'
import { createDatabase } from '../db/client.ts'
import type { HostedAppDeps } from '../http/app.ts'

export type HostedMode = Pick<
  HostedAppDeps,
  'auth' | 'isAllowed' | 'origin' | 'signup' | 'workspaceFor'
> & {
  close(): Promise<void>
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
  return {
    auth,
    isAllowed,
    origin: env.authUrl,
    signup: env.signupMode,
    workspaceFor: () => {
      throw problemResponse({
        status: 501,
        type: 'not_implemented',
        title: 'Not Implemented',
        detail: 'Hosted drawings are not stored yet.',
      })
    },
    close: () => database.close(),
  }
}
