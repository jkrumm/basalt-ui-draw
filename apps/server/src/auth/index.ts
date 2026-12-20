/**
 * What hosted mode adds to the app: Better Auth's own routes under `/api/auth`, the public probe `/api/config` and the
 * signed-in user at `/api/me`. The guard (`guard.ts`) is mounted before them.
 */
import { Problem } from 'basalt-server/elysia'
import { Elysia, t } from 'elysia'
import { userOf } from './guard.ts'
import type { Auth, SignupMode } from './service.ts'

const Config = t.Object({
  hosted: t.Boolean(),
  signup: t.Union([t.Literal('allowlist'), t.Literal('open')]),
  signin: t.Array(t.Literal('github')),
  imprintUrl: t.Optional(t.String()),
  privacyUrl: t.Optional(t.String()),
})

/** The legal pages of one deployment; an unset one is left out of the answer. */
export type LegalUrls = { readonly imprintUrl?: string; readonly privacyUrl?: string }

const Me = t.Object({
  id: t.String(),
  login: t.String(),
  name: t.String(),
  image: t.Union([t.String(), t.Null()]),
})

/** Better Auth reads the body itself and documents itself. */
const RAW = { parse: 'none', detail: { hide: true } } as const

export function authRoutes(options: {
  readonly auth: Auth
  readonly signup: SignupMode
  readonly legal?: LegalUrls
}) {
  const handle = ({ request }: { request: Request }) => options.auth.handler(request)
  // GET and POST by name, not `.all`: the web build's `GET /*` wins over an any-method route, so the GitHub callback
  // would be answered with a 404.
  return new Elysia()
    .get('/api/auth/*', RAW, handle)
    .post('/api/auth/*', RAW, handle)
    .get(
      '/api/config',
      { detail: { summary: 'How this server signs a user in' }, response: { 200: Config } },
      () => ({
        hosted: true,
        signup: options.signup,
        signin: ['github' as const],
        ...options.legal,
      }),
    )
    .get(
      '/api/me',
      {
        detail: { summary: 'The signed-in user' },
        response: { 200: Me, 401: Problem, 403: Problem },
      },
      ({ request }) => {
        const user = userOf(request)
        // The guard answered every request without a user.
        if (!user) throw new Error('/api/me is not behind the session guard')
        return { ...user }
      },
    )
}
