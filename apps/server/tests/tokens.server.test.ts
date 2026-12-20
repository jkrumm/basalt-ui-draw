/**
 * Access tokens against a real Postgres, through the hosted app. A user signs in with a session made by Better Auth's
 * own adapter; the drawings are a memory workspace per account.
 */
import { createHealth } from 'basalt-server/lifecycle'
import { startTestDatabase } from 'basalt-server/test'
import type { TestDatabase } from 'basalt-server/test'
import { createMemoryWorkspace } from 'basalt-ui-draw/core'
import type { Workspace } from 'basalt-ui-draw/core'
import { makeSignature } from 'better-auth/crypto'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { eq, sql } from 'drizzle-orm'
import { createAllowlist, createAuth } from '../src/auth/service.ts'
import { userOf } from '../src/auth/guard.ts'
import { createDatabase } from '../src/db/client.ts'
import type { Database } from '../src/db/client.ts'
import { accessToken } from '../src/db/token-schema.ts'
import { createHostedApp } from '../src/http/app.ts'
import type { ShareService } from '../src/share/service.ts'
import { usage } from '../src/store/quota.ts'
import { createTokenService, purgeAccount } from '../src/tokens/service.ts'
import type { TokenService } from '../src/tokens/service.ts'

const ORIGIN = 'https://draw.example.com'
const SECRET = 'test-secret-of-enough-length-0123456789'
const FROM_GITHUB = { method: 'oauth', oauth: { providerId: 'github' } } as const

let database: TestDatabase
let store: Database
let auth: ReturnType<typeof createAuth>
let tokens: TokenService
let app: ReturnType<typeof createHostedApp>
let now = Date.parse('2026-01-01T00:00:00.000Z')
const unlisted = new Set<string>()
const isAllowed = (login: string) => !unlisted.has(login)
const workspaces = new Map<string, Workspace>()

beforeAll(async () => {
  database = await startTestDatabase()
  store = createDatabase(database.url, 3)
  await store.migrate()
  auth = createAuth({
    db: store.db,
    baseUrl: ORIGIN,
    secret: SECRET,
    githubClientId: 'client',
    githubClientSecret: 'client-secret',
    isAllowed: createAllowlist('open', []),
    trustedProxyHeaders: [],
    trustedProxies: [],
    purgeAccount: async () => {},
    log: { warn: () => {}, error: () => {} },
  })
  tokens = createTokenService({ db: store.db, clock: () => now })
  app = createHostedApp({
    shares: {} as ShareService,
    log: { warn: () => {} },
    health: createHealth('test'),
    webDir: '/nonexistent',
    report: () => {},
    auth,
    tokens,
    usageOf: (accountId) => usage(store.db, accountId),
    isAllowed,
    origin: ORIGIN,
    signup: 'open',
    workspaceFor: (request) => {
      const id = userOf(request)?.id ?? ''
      const workspace = workspaces.get(id) ?? createMemoryWorkspace()
      workspaces.set(id, workspace)
      return workspace
    },
  })
}, 60_000)

afterAll(async () => {
  await store?.close()
  await database?.stop()
})

type Init = { method?: string; headers?: Record<string, string>; body?: string }

const call = (path: string, init: Init = {}) => app.handle(new Request(`${ORIGIN}${path}`, init))

async function signedIn(login: string) {
  const context = await auth.$context
  const user = await context.internalAdapter.createUser(
    { name: login, email: `${login}@example.com`, githubLogin: login },
    FROM_GITHUB,
  )
  const session = await context.internalAdapter.createSession(user.id)
  const value = `${session.token}.${await makeSignature(session.token, SECRET)}`
  const cookie = `${context.authCookies.sessionToken.name}=${encodeURIComponent(value)}`
  return { id: user.id, cookie }
}

const create = (cookie: string, body: unknown, headers: Record<string, string> = {}) =>
  call('/api/account/tokens', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie, origin: ORIGIN, ...headers },
    body: JSON.stringify(body),
  })

type Created = { id: string; name: string; scope: string; prefix: string; token: string }

async function created(
  cookie: string,
  scope: 'read' | 'write',
  name: string = scope,
): Promise<Created> {
  const response = await create(cookie, { name, scope })
  expect(response.status).toBe(201)
  return (await response.json()) as Created
}

const bearing = (token: string) => ({ authorization: `Bearer ${token}` })

const save = (token: string) =>
  call('/api/drawing?id=a.excalidraw', {
    method: 'PUT',
    headers: bearing(token),
    body: JSON.stringify({ type: 'excalidraw', version: 2, elements: [] }),
  })

const problemOf = async (response: Response) => [
  response.status,
  ((await response.json()) as { type: string }).type,
]

const rowOf = async (id: string) =>
  (await store.db.select().from(accessToken).where(eq(accessToken.id, id)))[0]

test('a token is shown once, stored as a hash and listed without its secret', async () => {
  const { cookie } = await signedIn('shown')
  const made = await created(cookie, 'write', 'laptop')
  expect(made.token).toStartWith('bud_')
  expect(made.token).toHaveLength(47)
  expect(made.prefix).toBe(made.token.slice(0, 8))
  const listed = await call('/api/account/tokens', { headers: { cookie } })
  const body = await listed.text()
  expect(body).not.toContain(made.token)
  expect(JSON.parse(body)).toEqual({
    tokens: [
      {
        id: made.id,
        name: 'laptop',
        prefix: made.prefix,
        scope: 'write',
        createdAt: new Date(now).toISOString(),
        lastUsedAt: null,
      },
    ],
  })
  const row = await rowOf(made.id)
  expect(row?.hash).toMatch(/^[0-9a-f]{64}$/)
  expect(row?.hash).not.toBe(made.token)
})

test('a write token reads and writes, a read token only reads', async () => {
  const { id, cookie } = await signedIn('scoped')
  const writer = await created(cookie, 'write')
  const reader = await created(cookie, 'read')
  expect((await save(writer.token)).status).toBe(200)
  expect((await call('/api/drawings', { headers: bearing(reader.token) })).status).toBe(200)
  const head = await call('/api/drawings', { method: 'HEAD', headers: bearing(reader.token) })
  expect(head.status).not.toBe(403)
  expect(await problemOf(await save(reader.token))).toEqual([403, 'token_read_only'])
  const me = await call('/api/me', { headers: bearing(reader.token) })
  expect(await me.json()).toMatchObject({ id, login: 'scoped' })
})

test('a revoked or unknown token is 401, and a cookie does not stand in for it', async () => {
  const { cookie } = await signedIn('revoking')
  const made = await created(cookie, 'read')
  const revoke = () =>
    call(`/api/account/tokens/${made.id}`, {
      method: 'DELETE',
      headers: { cookie, origin: ORIGIN },
    })
  expect((await revoke()).status).toBe(204)
  expect((await revoke()).status).toBe(204)
  for (const token of [made.token, 'bud_unknown']) {
    const response = await call('/api/drawings', { headers: { ...bearing(token), cookie } })
    expect(await problemOf(response)).toEqual([401, 'unauthorized'])
  }
  const listed = await call('/api/account/tokens', { headers: { cookie } })
  expect(await listed.json()).toEqual({ tokens: [] })
})

test("another account's token id is not found and stays live", async () => {
  const owner = await signedIn('owner')
  const other = await signedIn('other')
  const made = await created(owner.cookie, 'read')
  const revoke = (id: string) =>
    call(`/api/account/tokens/${id}`, {
      method: 'DELETE',
      headers: { cookie: other.cookie, origin: ORIGIN },
    })
  expect((await revoke(made.id)).status).toBe(404)
  expect((await revoke('not-a-uuid')).status).toBe(422)
  expect((await call('/api/drawings', { headers: bearing(made.token) })).status).toBe(200)
})

test('a token opens neither the token routes nor the sign-in routes', async () => {
  const { cookie } = await signedIn('minting')
  const { token, id } = await created(cookie, 'write')
  const headers = { ...bearing(token), cookie, origin: ORIGIN, 'content-type': 'application/json' }
  const attempts: [string, Init][] = [
    ['/api/account/tokens', { headers }],
    ['/api/account/tokens', { method: 'POST', headers, body: '{"name":"a","scope":"write"}' }],
    [`/api/account/tokens/${id}`, { method: 'DELETE', headers }],
    ['/api/auth/get-session', { headers }],
    ['/api/auth/delete-user', { method: 'POST', headers, body: '{}' }],
  ]
  for (const [path, init] of attempts) {
    const response = await call(path, init)
    expect([path, response.status]).toEqual([path, 401])
  }
  expect(await tokens.list((await rowOf(id))?.accountId ?? '')).toHaveLength(1)
})

test('a login removed from the allowlist loses its tokens too', async () => {
  const { cookie } = await signedIn('leaving')
  const { token } = await created(cookie, 'read')
  unlisted.add('leaving')
  const response = await call('/api/drawings', { headers: bearing(token) })
  expect(await problemOf(response)).toEqual([403, 'not_allowed'])
})

test('a name is 1 to 60 characters and a scope is read or write', async () => {
  const { cookie } = await signedIn('naming')
  for (const body of [
    { name: '', scope: 'read' },
    { name: 'x'.repeat(61), scope: 'read' },
    { name: 'a', scope: 'admin' },
  ]) {
    expect((await create(cookie, body)).status).toBe(422)
  }
  expect((await create(cookie, { name: 'x'.repeat(60), scope: 'read' })).status).toBe(201)
})

test('the 21st live token is refused, and a revoked one makes room', async () => {
  const { id, cookie } = await signedIn('many')
  const made = await Promise.all(
    Array.from({ length: 22 }, () => tokens.create(id, { name: 'a', scope: 'read' })),
  )
  expect(made.filter((token) => token !== null)).toHaveLength(20)
  const response = await create(cookie, { name: 'b', scope: 'read' })
  expect(await problemOf(response)).toEqual([409, 'token_limit'])
  await tokens.revoke(id, made.find((token) => token !== null)?.id ?? '')
  expect((await create(cookie, { name: 'b', scope: 'read' })).status).toBe(201)
})

test('the last use moves once inside a minute', async () => {
  const { cookie } = await signedIn('used')
  const { id, token } = await created(cookie, 'read')
  const use = async () => {
    await call('/api/drawings', { headers: bearing(token) })
    return (await rowOf(id))?.lastUsedAt?.getTime()
  }
  const first = now
  expect(await use()).toBe(first)
  now += 59_000
  expect(await use()).toBe(first)
  now += 1000
  expect(await use()).toBe(first + 60_000)
})

test("the purger removes the account's rows and no other's", async () => {
  const gone = await signedIn('purged')
  const kept = await signedIn('kept')
  const revoked = await created(gone.cookie, 'read')
  await tokens.revoke(gone.id, revoked.id)
  await created(gone.cookie, 'read')
  await created(kept.cookie, 'read')
  await purgeAccount(store.db, gone.id)
  const rows = await store.db.execute(sql`
    select account_id, count(*)::int as n from basalt_ui_draw.access_token
    where account_id in (${gone.id}, ${kept.id}) group by account_id`)
  expect(Array.from(rows)).toEqual([{ account_id: kept.id, n: 1 }])
})
