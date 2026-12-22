/**
 * Hosted mode's sign-in against a real Postgres. GitHub itself is the one fake: the OAuth callback runs as it is,
 * with its three calls to github.com answered here.
 */
import { createHealth } from 'basalt-server/lifecycle'
import { startTestDatabase } from 'basalt-server/test'
import type { TestDatabase } from 'basalt-server/test'
import { makeSignature } from 'better-auth/crypto'
import { getAuthTables } from 'better-auth/db'
import { afterAll, beforeAll, expect, spyOn, test } from 'bun:test'
import { getTableColumns, sql } from 'drizzle-orm'
import { purgeAccount, registerPurger } from '../src/account/purge.ts'
import { createAllowlist, createAuth } from '../src/auth/service.ts'
import * as schema from '../src/db/auth-schema.ts'
import { createDatabase } from '../src/db/client.ts'
import type { Database } from '../src/db/client.ts'
import { createHostedApp } from '../src/http/app.ts'
import type { ShareService } from '../src/share/service.ts'
import { usage } from '../src/store/quota.ts'
import { createTokenService } from '../src/tokens/service.ts'

const ORIGIN = 'https://draw.example.com'
const SECRET = 'test-secret-of-enough-length-0123456789'
/** What `createUser` is told about where a user comes from; only a `validateUserInfo` option would read it. */
const FROM_GITHUB = { method: 'oauth', oauth: { providerId: 'github' } } as const
const LISTED = ['Listed', 'renamed', 'purged', 'kept', 'removed', 'delete-early']

let database: TestDatabase
/** What the server was told, as its log would hold it. */
const reported: string[] = []
let store: Database
let auth: ReturnType<typeof createAuth>
let app: ReturnType<typeof createHostedApp>
const allowed = new Set(LISTED)
const isAllowed = (login: string) => createAllowlist('allowlist', [...allowed])(login)

beforeAll(async () => {
  database = await startTestDatabase()
  store = createDatabase(database.url, 2)
  await store.migrate()
  // A second boot finds the migrations applied.
  await store.migrate()
  auth = createAuth({
    db: store.db,
    baseUrl: ORIGIN,
    secret: SECRET,
    githubClientId: 'client',
    githubClientSecret: 'client-secret',
    isAllowed,
    trustedProxyHeaders: [],
    trustedProxies: [],
    purgeAccount,
    log: {
      warn: () => {},
      error: (message, attributes) => reported.push(`${message} ${String(attributes?.['error'])}`),
    },
  })
  app = createHostedApp({
    shares: {} as ShareService,
    log: { warn: () => {} },
    health: createHealth('test'),
    webDir: '/nonexistent',
    report: (error) => reported.push(String(error)),
    auth,
    isAllowed,
    origin: ORIGIN,
    signup: 'allowlist',
    tokens: createTokenService({ db: store.db, clock: Date.now }),
    usageOf: (accountId) => usage(store.db, accountId),
    workspaceFor: () => {
      throw new Response(null, { status: 501 })
    },
  })
})

afterAll(async () => {
  await store?.close()
  await database?.stop()
})

type Init = { method?: string; headers?: Record<string, string>; body?: string }

const call = (path: string, init: Init = {}) => app.handle(new Request(`${ORIGIN}${path}`, init))

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  call(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers },
    body: JSON.stringify(body),
  })

async function count(table: string): Promise<number> {
  const rows = await store.db.execute(
    sql.raw(`select count(*)::int as n from basalt_ui_draw.${table}`),
  )
  return Number(rows[0]?.['n'])
}

async function rowsOf(id: string) {
  const rows = await store.db.execute(sql`
    select (select count(*)::int from basalt_ui_draw."user" where id = ${id}) as "user",
      (select count(*)::int from basalt_ui_draw.session where user_id = ${id}) as session,
      (select count(*)::int from basalt_ui_draw.account where user_id = ${id}) as account`)
  return { ...rows[0] }
}

/** A user with a GitHub account and a session, made through Better Auth's own adapter, and its cookie. */
async function signedIn(login: string) {
  const context = await auth.$context
  const user = await context.internalAdapter.createUser(
    { name: login, email: `${login}@example.com`, githubLogin: login },
    FROM_GITHUB,
  )
  await context.internalAdapter.createAccount({
    userId: user.id,
    providerId: 'github',
    accountId: `github-${login}`,
  })
  const session = await context.internalAdapter.createSession(user.id)
  const value = `${session.token}.${await makeSignature(session.token, SECRET)}`
  const cookie = `${context.authCookies.sessionToken.name}=${encodeURIComponent(value)}`
  return { id: user.id, token: session.token, cookie }
}

/** GitHub's answers for one profile, then the callback the browser comes back to. */
async function signInWithGitHub(profile: { id: number; login: string; email: string | null }) {
  // A rate limit of earlier sign-ins must not answer for this one.
  await store.db.execute(sql`delete from basalt_ui_draw.rate_limit`)
  const started = await post('/api/auth/sign-in/social', { provider: 'github', callbackURL: '/' })
  const location = new URL(((await started.json()) as { url: string }).url)
  const state = location.searchParams.get('state') ?? ''
  const cookie = started.headers
    .getSetCookie()
    .map((entry) => entry.split(';')[0])
    .join('; ')
  const answers: Record<string, unknown> = {
    'https://github.com/login/oauth/access_token': { access_token: 'token', token_type: 'bearer' },
    'https://api.github.com/user': { ...profile, name: profile.login, avatar_url: null },
    'https://api.github.com/user/emails': [],
  }
  const real = globalThis.fetch
  const fake = async (input: Parameters<typeof fetch>[0]) => {
    const url = input instanceof Request ? input.url : String(input)
    if (!(url in answers)) throw new Error(`an unexpected call to ${url}`)
    return Response.json(answers[url])
  }
  const spy = spyOn(globalThis, 'fetch').mockImplementation(Object.assign(fake, real))
  try {
    return await call(`/api/auth/callback/github?code=code&state=${state}`, { headers: { cookie } })
  } finally {
    spy.mockRestore()
  }
}

const loginOf = async (email: string) =>
  (
    await store.db.execute(
      sql`select github_login from basalt_ui_draw."user" where email = ${email}`,
    )
  )[0]?.['github_login']

test('the schema holds every field Better Auth declares', () => {
  const tables = new Map(Object.entries(schema))
  for (const [name, table] of Object.entries(getAuthTables(auth.options))) {
    const drizzle = tables.get(name) as typeof schema.user
    const columns = Object.keys(getTableColumns(drizzle)).toSorted()
    expect([name, columns]).toEqual([name, ['id', ...Object.keys(table.fields)].toSorted()])
  }
})

test('there is no password sign-up, and no route that writes a user', async () => {
  const signUp = await post('/api/auth/sign-up/email', {
    email: 'a@example.com',
    password: 'password-1234',
    name: 'a',
  })
  expect(signUp.status).toBe(404)
  const { id, cookie } = await signedIn('kept')
  const update = await post('/api/auth/update-user', { githubLogin: 'listed' }, { cookie })
  expect(update.status).toBe(404)
  expect(await loginOf('kept@example.com')).toBe('kept')
  expect((await rowsOf(id))['user']).toBe(1)
})

test('/api/config is public and says how to sign in', async () => {
  const response = await call('/api/config')
  expect([response.status, await response.json()]).toEqual([
    200,
    { hosted: true, signup: 'allowlist', signin: ['github'] },
  ])
})

test('every other API path needs a session', async () => {
  for (const path of ['/api/me', '/api/drawings', '/api/drawing?id=a.excalidraw', '/api/nothing']) {
    const response = await call(path)
    expect([path, response.status, response.headers.get('content-type')]).toEqual([
      path,
      401,
      'application/problem+json',
    ])
  }
  const forged = await call('/api/me', {
    headers: { cookie: '__Secure-better-auth.session_token=a.b' },
  })
  expect(forged.status).toBe(401)
  const bearer = await call('/api/me', { headers: { authorization: 'Bearer anything' } })
  expect(bearer.status).toBe(401)
})

test('the sign-in routes and a published report are public, and the rest of /api is not', async () => {
  const session = spyOn(auth.api, 'getSession')
  try {
    expect((await call('/api/auth/x')).status).not.toBe(401)
    expect((await call('/api/s/y/report')).status).not.toBe(401)
    expect(session).not.toHaveBeenCalled()
    expect((await call('/api/shares')).status).toBe(401)
  } finally {
    session.mockRestore()
  }
})

test('a signed-in user is answered by /api/me, and has no drawing store yet', async () => {
  const { id, cookie } = await signedIn('listed')
  const me = await call('/api/me', { headers: { cookie } })
  expect([me.status, await me.json()]).toEqual([
    200,
    { id, login: 'listed', name: 'listed', image: null },
  ])
  expect((await call('/api/drawings', { headers: { cookie } })).status).toBe(501)
})

test('a write from another origin is refused', async () => {
  const { cookie } = await signedIn('renamed')
  for (const origin of ['https://evil.example.com', 'null']) {
    const response = await post('/api/mkdir', { folder: 'a' }, { cookie, origin })
    expect(response.status).toBe(403)
  }
  expect((await post('/api/mkdir', { folder: 'a' }, { cookie })).status).toBe(501)
})

test('a session near its renewal answers with a new cookie', async () => {
  allowed.add('refreshed')
  const { token, cookie } = await signedIn('refreshed')
  for (const path of ['/api/me', '/api/drawings']) {
    await store.db.execute(
      sql`update basalt_ui_draw.session set expires_at = (now() at time zone 'utc') + interval '1 day' where token = ${token}`,
    )
    const response = await call(path, { headers: { cookie } })
    expect(response.headers.getSetCookie().join()).toContain('session_token=')
  }
  allowed.delete('refreshed')
})

test('removing a login from the allowlist locks its session out at the next request', async () => {
  const { cookie } = await signedIn('removed')
  expect((await call('/api/me', { headers: { cookie } })).status).toBe(200)
  allowed.delete('removed')
  const response = await call('/api/me', { headers: { cookie } })
  expect([response.status, await response.json()]).toMatchObject([403, { type: 'not_allowed' }])
})

test('the sixth sign-in within 10 s is refused, and the count is in Postgres', async () => {
  await store.db.execute(sql`delete from basalt_ui_draw.rate_limit`)
  const statuses: number[] = []
  for (let attempt = 0; attempt < 6; attempt += 1) {
    statuses.push((await post('/api/auth/sign-in/social', { provider: 'github' })).status)
  }
  expect(statuses).toEqual([200, 200, 200, 200, 200, 429])
  expect(await count('rate_limit')).toBeGreaterThan(0)
})

test('a user with an unlisted githubLogin is refused by the hook', async () => {
  const context = await auth.$context
  const create = context.internalAdapter.createUser(
    { name: 'x', email: 'x@example.com', githubLogin: 'stranger' },
    FROM_GITHUB,
  )
  await expect(create).rejects.toThrow('not on the allowlist')
  expect(await loginOf('x@example.com')).toBeUndefined()
})

test('a GitHub sign-in of a listed account makes its user and sets the session cookie', async () => {
  const response = await signInWithGitHub({ id: 1, login: 'LISTED', email: null })
  expect([response.status, response.headers.get('location')]).toEqual([302, '/'])
  const cookie = response.headers.getSetCookie().find((entry) => entry.includes('session_token'))
  expect(cookie).toMatch(/HttpOnly/i)
  expect(cookie).toMatch(/Secure/i)
  expect(cookie).toMatch(/SameSite=Lax/i)
  expect(await loginOf('1+listed@users.noreply.github.com')).toBe('LISTED')
  const me = await call('/api/me', { headers: { cookie: cookie?.split(';')[0] ?? '' } })
  expect(await me.json()).toMatchObject({ login: 'LISTED' })
})

test('a GitHub sign-in of an unlisted account is refused and leaves no row', async () => {
  const before = await count('"user"')
  const response = await signInWithGitHub({
    id: 2,
    login: 'stranger',
    email: 'stranger@example.com',
  })
  expect(response.headers.get('location')).toContain('error=not_allowed')
  expect(response.headers.getSetCookie().join()).not.toContain('session_token=')
  expect([await count('"user"'), await loginOf('stranger@example.com')]).toEqual([
    before,
    undefined,
  ])
})

test('a renamed GitHub account is followed at its next sign-in', async () => {
  await signInWithGitHub({ id: 3, login: 'renamed', email: 'three@example.com' })
  allowed.add('new-name')
  await signInWithGitHub({ id: 3, login: 'new-name', email: 'three@example.com' })
  expect(await loginOf('three@example.com')).toBe('new-name')
  allowed.delete('new-name')
})

// Runs first of the deletions: no purger is registered in this process yet.
test('with no purger registered an account is not deleted', async () => {
  const { id, cookie } = await signedIn('delete-early')
  const response = await post('/api/auth/delete-user', {}, { cookie })
  expect([response.status, response.headers.get('content-type')]).toEqual([
    500,
    'application/problem+json',
  ])
  expect(reported.join()).toContain('no purger registered')
  expect(await rowsOf(id)).toEqual({ user: 1, session: 1, account: 1 })
})

test('deleting an account calls the purger and removes its rows; a throwing purger keeps them', async () => {
  const purged: string[] = []
  let failing = true
  registerPurger(async (accountId) => {
    if (failing) throw new Error('the store is down')
    purged.push(accountId)
  })
  const { id, cookie } = await signedIn('purged')

  expect((await post('/api/auth/delete-user', {}, { cookie })).status).toBe(500)
  expect(await rowsOf(id)).toEqual({ user: 1, session: 1, account: 1 })

  failing = false
  expect((await post('/api/auth/delete-user', {}, { cookie })).status).toBe(200)
  expect(purged).toEqual([id])
  expect(await rowsOf(id)).toEqual({ user: 0, session: 0, account: 0 })
})
