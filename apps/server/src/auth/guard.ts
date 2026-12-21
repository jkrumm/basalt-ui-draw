/**
 * The door of hosted mode: every `/api` path needs a session or an access token unless it is public, a write sent by
 * a browser must come from the public origin, and a login removed from the allowlist is refused on its next request.
 * A token never opens the sign-in routes or the account's own, a read token only reads, and publishing takes a write
 * token even to list the links.
 *
 * basalt-server's `bearer` is the deny-by-default door: its async `authenticate` looks the session or the token up in
 * the database and hands a refreshed or cleared `Set-Cookie` back, and `guardedPrefixes` leaves the web build open.
 * What it cannot say stays here, each with its reason: a 403 (it only answers 401, so the same-origin write check,
 * the allowlist re-check and the read token's refusal run in a hook after it), a token's per-path scope (a token is
 * refused on the sign-in prefix and `SESSION_PATHS`, checked inside `authenticate`), and a public prefix (`publicPaths` compares whole
 * paths, so `/api/auth/*` and `/api/s/*` are admitted inside `authenticate` until basalt-server has
 * `publicPrefixes`, issue_9034).
 */
import { bearer, problemResponse } from 'basalt-server/elysia'
import { Elysia } from 'elysia'
import type { TokenService } from '../tokens/service.ts'
import type { Auth } from './service.ts'

export type User = {
  readonly id: string
  readonly login: string
  readonly name: string
  readonly image: string | null
}

export type SessionGuardOptions = {
  readonly auth: Auth
  readonly tokens: Pick<TokenService, 'resolve'>
  /** The origin a browser's write must name */
  readonly origin: string
  readonly isAllowed: (login: string) => boolean
}

const PUBLIC_PATHS = ['/api/config', '/api/health', '/api/openapi.json']
const AUTH_PREFIX = '/api/auth/'
/** A published snapshot and its report route, for anyone with the link */
const SHARED_PREFIX = '/api/s/'
const WRITES = ['POST', 'PUT', 'PATCH', 'DELETE']
const READS = ['GET', 'HEAD']
/** Only this app's tokens; any other `Authorization` is ignored and the cookie decides. */
const TOKEN_HEADER = /^bearer +(bud_.*)$/i
/** The name `bearer` is told for a path that is public by prefix; no user stands behind it. */
const PUBLIC_CALLER = 'public'

/** Who `authenticate` let in, for the hook after it and for `userOf`. */
type Admitted = { readonly user: User; readonly readOnlyToken: boolean }

const admitted = new WeakMap<Request, Admitted>()

/** The user of a request the guard let in; `undefined` on a public path and outside `/api`. */
export const userOf = (request: Request): User | undefined => admitted.get(request)?.user

const SESSION_PATHS = ['/api/account']
/** Publishing a drawing: the links are public, so no read token touches them */
const PUBLISH_PATHS = ['/api/share', '/api/shares']

const under = (path: string, owned: readonly string[]): boolean =>
  owned.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))

/** Where a token is refused: the sign-in routes and the account's own, its tokens and its deletion among them. */
const sessionOnly = (path: string): boolean =>
  path.startsWith(AUTH_PREFIX) || under(path, SESSION_PATHS)

const publicByPrefix = (path: string): boolean =>
  path.startsWith(AUTH_PREFIX) || path.startsWith(SHARED_PREFIX)

export function sessionGuard(options: SessionGuardOptions) {
  const authenticate = async (request: Request) => {
    const path = new URL(request.url).pathname
    const token = TOKEN_HEADER.exec(request.headers.get('authorization') ?? '')?.[1]
    // Refused before the prefix is: a token opens no sign-in route, public as they are.
    if (token !== undefined && sessionOnly(path)) return undefined
    if (publicByPrefix(path)) return PUBLIC_CALLER

    if (token !== undefined) {
      const found = await options.tokens.resolve(token)
      if (found === null) return undefined
      admitted.set(request, { user: found.user, readOnlyToken: found.scope !== 'write' })
      return found.user.id
    }

    const { response, headers } = await options.auth.api.getSession({
      headers: request.headers,
      returnHeaders: true,
    })
    // A refreshed session cookie, or the removal of a dead one: `bearer` sets them on the 401 too.
    if (response === null) return { caller: undefined, headers }
    const { id, name, image, githubLogin } = response.user
    admitted.set(request, {
      user: { id, login: githubLogin, name, image: image ?? null },
      readOnlyToken: false,
    })
    return { caller: id, headers }
  }

  return new Elysia()
    .use(
      bearer({
        tokens: [],
        publicPaths: PUBLIC_PATHS,
        guardedPrefixes: ['/api'],
        authenticate,
      }),
    )
    .onRequest(({ request, set }) => {
      const who = admitted.get(request)
      if (who === undefined) return undefined
      const refuse = (type: string, detail: string) => {
        // A returned Response leaves set.status at 200 for the access log and the span.
        set.status = 403
        return problemResponse({ status: 403, type, title: 'Forbidden', detail })
      }

      const origin = request.headers.get('origin')
      if (WRITES.includes(request.method) && origin !== null && origin !== options.origin) {
        return refuse('forbidden_origin', 'A write from another origin is refused.')
      }
      const path = new URL(request.url).pathname
      const reads = READS.includes(request.method) && !under(path, PUBLISH_PATHS)
      if (who.readOnlyToken && !reads) return refuse('token_read_only', 'This token only reads.')
      if (!options.isAllowed(who.user.login)) {
        return refuse('not_allowed', 'This GitHub account is not on the allowlist.')
      }
      return undefined
    })
}
