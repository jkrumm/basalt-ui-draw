/**
 * The door of hosted mode: every `/api` path needs a session or an access token unless it is listed as public, a write
 * sent by a browser must come from the public origin, and a login removed from the allowlist is refused on its next
 * request. A token never opens the sign-in routes or the account's own, a read token only reads, and publishing takes a
 * write token even to list the links. The app's own, as
 * basalt-server's `bearer` asks synchronously and a session or a token is a database row.
 */
import { problemResponse } from 'basalt-server/elysia'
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

const PUBLIC_PATHS = new Set(['/api/config', '/api/health', '/api/openapi.json'])
const AUTH_PREFIX = '/api/auth/'
/** A published snapshot and its report route, for anyone with the link */
const SHARED_PREFIX = '/api/s/'
const WRITES = ['POST', 'PUT', 'PATCH', 'DELETE']
const READS = ['GET', 'HEAD']
/** Only this app's tokens; any other `Authorization` is ignored and the cookie decides. */
const TOKEN_HEADER = /^bearer +(bud_.*)$/i

const users = new WeakMap<Request, User>()

/** The user of a request the guard let in; `undefined` on a public path and outside `/api`. */
export const userOf = (request: Request): User | undefined => users.get(request)

function guarded(path: string): boolean {
  if (path !== '/api' && !path.startsWith('/api/')) return false
  return !PUBLIC_PATHS.has(path) && !path.startsWith(AUTH_PREFIX) && !path.startsWith(SHARED_PREFIX)
}

const SESSION_PATHS = ['/api/account']
/** Publishing a drawing: the links are public, so no read token touches them */
const PUBLISH_PATHS = ['/api/share', '/api/shares']

const under = (path: string, owned: readonly string[]): boolean =>
  owned.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))

/** Where a token is refused: the sign-in routes and the account's own, its tokens and its deletion among them. */
const sessionOnly = (path: string): boolean =>
  path.startsWith(AUTH_PREFIX) || under(path, SESSION_PATHS)

export function sessionGuard(options: SessionGuardOptions) {
  return new Elysia().onRequest(async (context) => {
    const { request, set } = context
    const refuse = (status: 401 | 403, type: string, detail: string) => {
      // A returned Response leaves set.status at 200 for the access log and the span.
      set.status = status
      const title = status === 401 ? 'Unauthorized' : 'Forbidden'
      return problemResponse({ status, type, title, detail })
    }

    // The path the router matches on, which the hook's type leaves out. Missing, it is guarded and takes no token.
    const matched = 'path' in context && typeof context.path === 'string' ? context.path : undefined
    const token = TOKEN_HEADER.exec(request.headers.get('authorization') ?? '')?.[1]
    if (token !== undefined && (matched === undefined || sessionOnly(matched))) {
      return refuse(401, 'unauthorized', 'This path takes a session, not a token.')
    }
    if (!guarded(matched ?? '/api')) return undefined

    const origin = request.headers.get('origin')
    if (WRITES.includes(request.method) && origin !== null && origin !== options.origin) {
      return refuse(403, 'forbidden_origin', 'A write from another origin is refused.')
    }

    const admit = (user: User) => {
      if (!options.isAllowed(user.login)) {
        return refuse(403, 'not_allowed', 'This GitHub account is not on the allowlist.')
      }
      users.set(request, user)
      return undefined
    }

    if (token !== undefined) {
      const found = await options.tokens.resolve(token)
      if (found === null) return refuse(401, 'unauthorized', 'The token is unknown or revoked.')
      const reads = READS.includes(request.method) && !under(matched ?? '', PUBLISH_PATHS)
      if (found.scope !== 'write' && !reads) {
        return refuse(403, 'token_read_only', 'This token only reads.')
      }
      return admit(found.user)
    }

    const { response, headers } = await options.auth.api.getSession({
      headers: request.headers,
      returnHeaders: true,
    })
    // A refreshed session cookie, or the removal of a dead one.
    const cookies = headers.getSetCookie()
    if (cookies.length > 0) set.headers['set-cookie'] = cookies
    if (response === null) return refuse(401, 'unauthorized', 'Sign in with GitHub.')

    const { id, name, image, githubLogin } = response.user
    return admit({ id, login: githubLogin, name, image: image ?? null })
  })
}
