/**
 * Better Auth: GitHub sign-in only, no password and no outgoing mail, sessions and the rate limit in Postgres. Every
 * option a release could move is written out.
 */
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError } from 'better-auth/api'
import { betterAuth } from 'better-auth'
import type { Log } from 'basalt-server/telemetry'
import * as schema from '../db/auth-schema.ts'
import { withoutParameters } from '../db/client.ts'
import type { Database } from '../db/client.ts'

export type SignupMode = 'allowlist' | 'open'

/** GitHub logins are one name in any letter case. */
export function createAllowlist(mode: SignupMode, logins: readonly string[]) {
  const listed = new Set(logins.map((login) => login.toLowerCase()))
  return (login: string): boolean => mode === 'open' || listed.has(login.toLowerCase())
}

export type AuthDeps = {
  readonly db: Database['db']
  /** The public origin, as the browser sees it */
  readonly baseUrl: string
  readonly secret: string
  readonly githubClientId: string
  readonly githubClientSecret: string
  readonly isAllowed: (login: string) => boolean
  readonly trustedProxyHeaders: readonly string[]
  readonly trustedProxies: readonly string[]
  /** Removes everything an account owns; a throw keeps the account */
  readonly purgeAccount: (accountId: string) => Promise<void>
  /** Where Better Auth's own warnings and errors go, those it answers without throwing */
  readonly log: Pick<Log, 'warn' | 'error'>
}

export function createAuth(deps: AuthDeps) {
  return betterAuth({
    appName: 'Draw',
    baseURL: deps.baseUrl,
    basePath: '/api/auth',
    secret: deps.secret,
    trustedOrigins: [new URL(deps.baseUrl).origin],
    database: drizzleAdapter(deps.db, { provider: 'pg', schema }),
    telemetry: { enabled: false },
    // A failure leaves through the server's one error handler: a problem document and one report.
    onAPIError: { throw: true },
    logger: {
      level: 'warn',
      log: (level, message, ...rest) => {
        const [error, ...detail] = rest.map(withoutParameters)
        deps.log[level === 'error' ? 'error' : 'warn'](`auth: ${message}`, {
          error,
          ...(detail.length > 0 && { detail }),
        })
      },
    },
    // No client writes a user: the GitHub login decides who may come in.
    disabledPaths: ['/sign-up/email', '/update-user'],
    socialProviders: {
      github: {
        clientId: deps.githubClientId,
        clientSecret: deps.githubClientSecret,
        disableDefaultScope: true,
        scope: ['read:user', 'user:email'],
        // A renamed GitHub account is followed at its next sign-in, so the allowlist names its current login.
        overrideUserInfoOnSignIn: true,
        mapProfileToUser: (profile) => ({
          githubLogin: profile.login,
          // GitHub hides a private email; this is its own no-reply address of the account.
          email: profile.email ?? `${profile.id}+${profile.login}@users.noreply.github.com`,
        }),
      },
    },
    account: { accountLinking: { enabled: false }, encryptOAuthTokens: true },
    user: {
      // Writable, or the value mapped from the GitHub profile is dropped. `disabledPaths` closes the client's way in.
      additionalFields: { githubLogin: { type: 'string', required: true } },
      // No mail callback: a session younger than `freshAge` deletes its own account.
      deleteUser: { enabled: true, beforeDelete: (user) => deps.purgeAccount(user.id) },
    },
    session: {
      expiresIn: 604_800,
      updateAge: 86_400,
      freshAge: 86_400,
      // Every request reads the row, so a removed login or a revoked session stops at once.
      cookieCache: { enabled: false },
    },
    rateLimit: {
      enabled: true,
      storage: 'database',
      window: 60,
      max: 100,
      customRules: { '/sign-in/*': { window: 10, max: 5 } },
    },
    advanced: {
      // An empty list reads no header: the default would trust the client's own X-Forwarded-For.
      ipAddress: {
        ipAddressHeaders: [...deps.trustedProxyHeaders],
        trustedProxies: [...deps.trustedProxies],
      },
      // Written out: the default of both is off under NODE_ENV=test.
      disableCSRFCheck: false,
      disableOriginCheck: false,
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            const login = user['githubLogin']
            if (typeof login !== 'string' || !deps.isAllowed(login)) {
              throw new APIError('FORBIDDEN', {
                code: 'not_allowed',
                message: 'This GitHub account is not on the allowlist.',
              })
            }
          },
        },
      },
    },
  })
}

export type Auth = ReturnType<typeof createAuth>
