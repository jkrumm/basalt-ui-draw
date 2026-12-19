/**
 * The door of hosted mode: every `/api` path needs a session unless it is listed as public, a write sent by a browser
 * must come from the public origin, and a login removed from the allowlist is refused on its next request. The app's
 * own, as basalt-server's `bearer` asks synchronously and a session is a database row.
 */
import { problemResponse } from 'basalt-server/elysia'
import { Elysia } from 'elysia'
import type { Auth } from './service.ts'

export type User = {
  readonly id: string
  readonly login: string
  readonly name: string
  readonly image: string | null
}

export type SessionGuardOptions = {
  readonly auth: Auth
  /** The origin a browser's write must name */
  readonly origin: string
  readonly isAllowed: (login: string) => boolean
}

const PUBLIC_PATHS = new Set(['/api/config', '/api/health', '/api/openapi.json'])
const AUTH_PREFIX = '/api/auth/'
const WRITES = ['POST', 'PUT', 'PATCH', 'DELETE']

const users = new WeakMap<Request, User>()

/** The user of a request the guard let in; `undefined` on a public path and outside `/api`. */
export const userOf = (request: Request): User | undefined => users.get(request)

function guarded(path: string): boolean {
  if (path !== '/api' && !path.startsWith('/api/')) return false
  return !PUBLIC_PATHS.has(path) && !path.startsWith(AUTH_PREFIX)
}

export function sessionGuard(options: SessionGuardOptions) {
  return new Elysia().onRequest(async (context) => {
    const { request, set } = context
    const refuse = (status: 401 | 403, type: string, detail: string) => {
      // A returned Response leaves set.status at 200 for the access log and the span.
      set.status = status
      const title = status === 401 ? 'Unauthorized' : 'Forbidden'
      return problemResponse({ status, type, title, detail })
    }

    // The path the router matches on, which the hook's type leaves out. Missing, it is guarded.
    const path = 'path' in context && typeof context.path === 'string' ? context.path : '/api'
    if (!guarded(path)) return undefined

    const origin = request.headers.get('origin')
    if (WRITES.includes(request.method) && origin !== null && origin !== options.origin) {
      return refuse(403, 'forbidden_origin', 'A write from another origin is refused.')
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
    if (!options.isAllowed(githubLogin)) {
      return refuse(403, 'not_allowed', 'This GitHub account is not on the allowlist.')
    }
    users.set(request, { id, login: githubLogin, name, image: image ?? null })
    return undefined
  })
}
