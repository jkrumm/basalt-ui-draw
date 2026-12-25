/**
 * The account's own routes and its deletion against a real Postgres, through the hosted app: the drawings are the
 * server's own store, the bucket is the in-memory fake, and the purgers are the ones hosted mode registers. They are
 * handed to this app's auth, not registered: the registry is per process and `auth.server.test.ts` needs it empty.
 */
import { createHealth } from 'basalt-server/lifecycle'
import { startTestDatabase } from 'basalt-server/test'
import type { TestDatabase } from 'basalt-server/test'
import type { DrawingFile } from 'basalt-ui-draw/core'
import { makeSignature } from 'better-auth/crypto'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { accountPurgers } from '../src/account/index.ts'
import { userOf } from '../src/auth/guard.ts'
import { createAllowlist, createAuth } from '../src/auth/service.ts'
import { parseEnv } from '../src/core/env.ts'
import { createDatabase } from '../src/db/client.ts'
import type { Database } from '../src/db/client.ts'
import { createHostedApp } from '../src/http/app.ts'
import type { HostedAppDeps } from '../src/http/app.ts'
import { createShareService } from '../src/share/service.ts'
import { createFakeObjectStore } from '../src/store/object-store.ts'
import { createServerPreviews } from '../src/store/previews.ts'
import { usage } from '../src/store/quota.ts'
import { createServerWorkspace } from '../src/store/server-workspace.ts'
import { createTokenService } from '../src/tokens/service.ts'

const ORIGIN = 'https://draw.example.com'
const SECRET = 'test-secret-of-enough-length-0123456789'
const FROM_GITHUB = { method: 'oauth', oauth: { providerId: 'github' } } as const

const variables = {
  DRAW_MODE: 'hosted',
  APP_ENV: 'prod',
  HOST: '0.0.0.0',
  DATABASE_URL: 'postgres://draw@127.0.0.1:5432/draw',
  BETTER_AUTH_URL: ORIGIN,
  BETTER_AUTH_SECRET: SECRET,
  EDGE_SECRET: 'e'.repeat(32),
  GITHUB_CLIENT_ID: 'id',
  GITHUB_CLIENT_SECRET: 'secret',
  S3_ENDPOINT: 'https://s3.example.com',
  S3_REGION: 'region',
  S3_BUCKET: 'bucket',
  S3_KEY_ID: 'key-id',
  S3_APP_KEY: 'app-key',
}

let database: TestDatabase
let store: Database
let auth: ReturnType<typeof createAuth>
const objects = createFakeObjectStore(Date.now)

beforeAll(async () => {
  database = await startTestDatabase()
  store = createDatabase(database.url, 3)
  await store.migrate()
  const purgers = accountPurgers({ db: store.db, objects })
  auth = createAuth({
    db: store.db,
    baseUrl: ORIGIN,
    secret: SECRET,
    githubClientId: 'client',
    githubClientSecret: 'client-secret',
    isAllowed: createAllowlist('open', []),
    trustedProxyHeaders: [],
    trustedProxies: [],
    purgeAccount: async (accountId) => {
      for (const purge of purgers) await purge(accountId)
    },
    log: { warn: () => {}, error: () => {} },
  })
})

afterAll(async () => {
  await store?.close()
  await database?.stop()
})

const workspaceOf = (accountId: string) =>
  createServerWorkspace({
    db: store.db,
    objects,
    accountId,
    clock: Date.now,
    log: { error: () => {} },
  })

function hostedApp(legal?: HostedAppDeps['legal']) {
  return createHostedApp({
    health: createHealth('test'),
    webDir: '/nonexistent',
    report: () => {},
    auth,
    tokens: createTokenService({ db: store.db, clock: Date.now }),
    usageOf: (accountId) => usage(store.db, accountId),
    ...(legal && { legal }),
    isAllowed: () => true,
    origin: ORIGIN,
    signup: 'open',
    workspaceFor: (request) => workspaceOf(userOf(request)?.id ?? ''),
    shares: createShareService({ db: store.db, objects, clock: Date.now }),
    log: { warn: () => {} },
  })
}

type Init = { method?: string; headers?: Record<string, string>; body?: string }

const call = (path: string, init: Init = {}) =>
  hostedApp().handle(new Request(`${ORIGIN}${path}`, init))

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
  return { id: user.id, headers: { cookie, origin: ORIGIN } }
}

const TABLES = ['user', 'session', 'account', 'drawing', 'revision', 'access_token', 'share']

async function rowCounts() {
  const counts: Record<string, number> = {}
  for (const table of TABLES) {
    const rows = await store.db.execute(
      sql.raw(`select count(*)::int as n from basalt_ui_draw."${table}"`),
    )
    counts[table] = Number(rows[0]?.['n'])
  }
  return counts
}

const configOf = async (env: Record<string, string>) => {
  const app = hostedApp(parseEnv({ ...variables, ...env }).hosted?.legal)
  return (await app.handle(new Request(`${ORIGIN}/api/config`))).json()
}

test('/api/config names no legal page while the variables are empty', async () => {
  for (const env of [{}, { IMPRINT_URL: '', PRIVACY_URL: '' }] as Record<string, string>[]) {
    expect(await configOf(env)).toEqual({ hosted: true, signup: 'open', signin: ['github'] })
  }
})

test('/api/config names the legal pages that are set', async () => {
  const imprintUrl = 'https://example.com/imprint'
  const privacyUrl = 'https://example.com/privacy'
  expect(await configOf({ IMPRINT_URL: imprintUrl, PRIVACY_URL: privacyUrl })).toMatchObject({
    imprintUrl,
    privacyUrl,
  })
  const one = await configOf({ PRIVACY_URL: privacyUrl })
  expect(one).toMatchObject({ privacyUrl })
  expect(one).not.toHaveProperty('imprintUrl')
})

test('a legal URL that is not https stops the boot, naming its variable', () => {
  for (const name of ['IMPRINT_URL', 'PRIVACY_URL']) {
    for (const value of ['http://example.com/page', 'example.com/page']) {
      expect(() => parseEnv({ ...variables, [name]: value })).toThrow(`${name}: an https URL`)
    }
  }
})

test('usage of an empty account is zero with the limits', async () => {
  const { headers } = await signedIn('empty')
  const response = await call('/api/account/usage', { headers })
  expect([response.status, await response.json()]).toEqual([
    200,
    {
      drawings: 0,
      bytes: 0,
      limits: { drawings: 200, bytes: 104_857_600, drawingBytes: 5_242_880 },
    },
  ])
  expect((await call('/api/account/usage')).status).toBe(401)
})

test('deleting an account removes its rows and objects, and its cookie opens nothing', async () => {
  await store.db.execute(sql`delete from basalt_ui_draw."user"`)
  const { id, headers } = await signedIn('leaving')
  const doc: DrawingFile = { type: 'excalidraw', version: 2, elements: [] }
  const saved = await workspaceOf(id).save('a.excalidraw', doc, null)
  if (!saved.ok) throw new Error('not saved')
  await createServerPreviews({ db: store.db, objects, accountId: id }).put(
    'a.excalidraw',
    saved.rev,
    'image/png',
    new TextEncoder().encode('png'),
  )
  const made = await call('/api/account/tokens', {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'cli', scope: 'read' }),
  })
  expect(made.status).toBe(201)
  const shared = await call('/api/share?id=a.excalidraw', { method: 'POST', headers })
  expect(shared.status).toBe(200)
  expect(await rowCounts()).toEqual({
    user: 1,
    session: 1,
    account: 1,
    drawing: 1,
    revision: 1,
    access_token: 1,
    share: 1,
  })
  expect((await objects.list('')).length).toBeGreaterThanOrEqual(3)

  const deleted = await call('/api/auth/delete-user', {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: '{}',
  })
  expect(deleted.status).toBe(200)
  expect(Object.values(await rowCounts())).toEqual(TABLES.map(() => 0))
  expect(await objects.list('')).toEqual([])
  expect((await call('/api/me', { headers })).status).toBe(401)
})

test('deleting with a sign-in older than a day is refused with a code the app can read', async () => {
  const { id, headers } = await signedIn('stale')
  await store.db.execute(
    sql`update basalt_ui_draw.session set created_at = (now() at time zone 'utc') - interval '2 days' where user_id = ${id}`,
  )
  const refused = await call('/api/auth/delete-user', {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: '{}',
  })
  expect([refused.status, await refused.json()]).toMatchObject([400, { code: 'SESSION_EXPIRED' }])
})
