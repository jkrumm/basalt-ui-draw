/**
 * Publishing against a real Postgres, through the hosted app: the drawings are the server's own store, the bucket is
 * the in-memory fake, and a user signs in with a session made by Better Auth's own adapter.
 */
import { createHealth } from 'basalt-server/lifecycle'
import { startTestDatabase } from 'basalt-server/test'
import type { TestDatabase } from 'basalt-server/test'
import { parseDrawing } from 'basalt-ui-draw/core'
import type { DrawingFile } from 'basalt-ui-draw/core'
import { makeSignature } from 'better-auth/crypto'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { purgeAccount, registerPurger } from '../src/account/purge.ts'
import { userOf } from '../src/auth/guard.ts'
import { createAllowlist, createAuth } from '../src/auth/service.ts'
import { createDatabase } from '../src/db/client.ts'
import type { Database } from '../src/db/client.ts'
import { createHostedApp } from '../src/http/app.ts'
import { TITLE_HEADER } from '../src/share/index.ts'
import { MAX_REPORTS, MAX_SHARES, createShareService, purgeShares } from '../src/share/service.ts'
import { publicScene } from '../src/share/scene.ts'
import { sweepShares } from '../src/share/sweep.ts'
import { createFakeObjectStore } from '../src/store/object-store.ts'
import { usage } from '../src/store/quota.ts'
import { createServerWorkspace } from '../src/store/server-workspace.ts'
import { createTokenService } from '../src/tokens/service.ts'

const ORIGIN = 'https://draw.example.com'
const SECRET = 'test-secret-of-enough-length-0123456789'
const FROM_GITHUB = { method: 'oauth', oauth: { providerId: 'github' } } as const
const HOUR = 3_600_000

let database: TestDatabase
let store: Database
let auth: ReturnType<typeof createAuth>
let app: ReturnType<typeof createHostedApp>
let now = Date.now()
const clock = () => now
const objects = createFakeObjectStore(clock)
const warnings: unknown[][] = []

const workspaceOf = (accountId: string) =>
  createServerWorkspace({ db: store.db, objects, accountId, clock, log: { error: () => {} } })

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
    purgeAccount,
    log: { warn: () => {}, error: () => {} },
  })
  app = createHostedApp({
    health: createHealth('test'),
    webDir: '/nonexistent',
    report: () => {},
    auth,
    tokens: createTokenService({ db: store.db, clock }),
    usageOf: (accountId) => usage(store.db, accountId),
    isAllowed: () => true,
    origin: ORIGIN,
    signup: 'open',
    workspaceFor: (request) => workspaceOf(userOf(request)?.id ?? ''),
    shares: createShareService({ db: store.db, objects, clock }),
    log: { warn: (...record: unknown[]) => void warnings.push(record) },
  })
})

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
  const headers = { cookie, origin: ORIGIN }
  return { id: user.id, headers, workspace: workspaceOf(user.id) }
}

type Account = Awaited<ReturnType<typeof signedIn>>

function drawing(text: string): DrawingFile {
  return {
    type: 'excalidraw',
    version: 2,
    elements: [
      {
        id: 'a',
        type: 'text',
        x: 0,
        y: 0,
        width: 10,
        height: 10,
        version: 1,
        versionNonce: 1,
        isDeleted: false,
        text,
      },
    ],
  }
}

async function saved(account: Account, path: string, text: string) {
  const current = await account.workspace.read(path).catch(() => null)
  const result = await account.workspace.save(path, drawing(text), current?.rev ?? null)
  expect(result.ok).toBe(true)
}

type Published = { id: string; url: string; updatedAt: string }

const post = (account: Account, path: string) =>
  call(`/api/share?id=${encodeURIComponent(path)}`, { method: 'POST', headers: account.headers })

async function published(account: Account, path: string): Promise<Published> {
  const response = await post(account, path)
  expect(response.status).toBe(200)
  return (await response.json()) as Published
}

const revoke = (account: Account, id: string) =>
  call(`/api/shares/${id}`, { method: 'DELETE', headers: account.headers })

const report = (id: string, reason: unknown = 'not yours') =>
  call(`/api/s/${id}/report`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ reason }),
  })

const textOf = async (id: string) => {
  const scene = (await (await call(`/api/s/${id}`)).json()) as DrawingFile
  return (scene.elements[0] as unknown as { text: string }).text
}

const problemOf = async (response: Response) => {
  const body = (await response.json()) as { type: string }
  return [response.status, body.type]
}

const reportsOf = async (id: string) => {
  const rows = await store.db.execute(
    sql`select count(*)::int as n from basalt_ui_draw.share_report where share_id = ${id}`,
  )
  return Array.from(rows)[0]?.['n']
}

const keysOf = async (id: string) =>
  (await objects.list(`shares/${id}/`)).map((object) => object.key)

test('publishing answers a 22-character id and anyone reads the scene with its headers', async () => {
  const account = await signedIn('publisher')
  await saved(account, 'plans/My map.excalidraw', 'hello')
  const made = await published(account, 'plans/My map.excalidraw')
  expect(made.id).toMatch(/^[A-Za-z0-9_-]{22}$/)
  expect(made.url).toBe(`${ORIGIN}/s/${made.id}`)

  const response = await call(`/api/s/${made.id}`)
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow')
  expect(response.headers.get('referrer-policy')).toBe('no-referrer')
  expect(decodeURIComponent(response.headers.get(TITLE_HEADER) ?? '')).toBe('My map')
  expect((await response.json()) as DrawingFile).toMatchObject(drawing('hello'))

  const list = await call('/api/shares', { headers: account.headers })
  expect(await list.json()).toMatchObject({
    shares: [{ id: made.id, drawingId: 'plans/My map.excalidraw', url: made.url }],
  })
})

test('publishing again keeps the link, serves the new content and leaves one object', async () => {
  const account = await signedIn('again')
  await saved(account, 'a.excalidraw', 'first')
  const first = await published(account, 'a.excalidraw')
  await saved(account, 'a.excalidraw', 'second')
  expect(await textOf(first.id)).toBe('first')
  now += 1000
  const second = await published(account, 'a.excalidraw')
  expect(second.id).toBe(first.id)
  expect(second.updatedAt).not.toBe(first.updatedAt)
  expect(await textOf(first.id)).toBe('second')
  expect(await keysOf(first.id)).toHaveLength(1)
})

test('two publishes at once give one link', async () => {
  const account = await signedIn('racing')
  await saved(account, 'a.excalidraw', 'one')
  const made = await Promise.all([
    published(account, 'a.excalidraw'),
    published(account, 'a.excalidraw'),
  ])
  expect(made[0].id).toBe(made[1].id)
  expect(await textOf(made[0].id)).toBe('one')
  // The one object is under the link's own id, where the purger looks.
  expect(await keysOf(made[0].id)).toHaveLength(1)
})

test('a snapshot holds what the drawing shows: no deleted element, unused file or own HTML', async () => {
  const account = await signedIn('filtered')
  const [text] = drawing('shown').elements
  const element = (id: string, extra: Record<string, unknown>) => ({ ...text!, id, ...extra })
  const file = (id: string) => ({ id, mimeType: 'image/png', dataURL: `data:${id}`, created: 1 })
  const saving = await account.workspace.save(
    'a.excalidraw',
    {
      type: 'excalidraw',
      version: 2,
      elements: [
        element('box', {
          type: 'rectangle',
          boundElements: [{ id: 'secret', type: 'text' }],
          frameId: 'old-frame',
        }),
        element('secret', { isDeleted: true, text: 'deleted words', containerId: 'box' }),
        element('old-frame', { type: 'frame', isDeleted: true }),
        element('arrow', {
          type: 'arrow',
          points: [
            [0, 0],
            [1, 1],
          ],
          startBinding: { elementId: 'box' },
          endBinding: { elementId: 'secret' },
        }),
        element('page', { type: 'iframe', customData: { generationData: { html: 'own page' } } }),
        element('image', { type: 'image', fileId: 'kept' }),
        element('gone', { type: 'image', fileId: 'dropped', isDeleted: true }),
      ],
      files: { kept: file('kept'), dropped: file('dropped') },
    },
    null,
  )
  expect(saving.ok).toBe(true)
  const made = await published(account, 'a.excalidraw')
  const body = await (await call(`/api/s/${made.id}`)).text()
  for (const left of ['deleted words', 'own page', 'data:dropped', 'old-frame', '"secret"']) {
    expect(body).not.toContain(left)
  }
  const parsed = parseDrawing(body)
  expect(parsed.ok && parsed.doc.elements.map((one) => one.id)).toEqual(['box', 'arrow', 'image'])
  expect(parsed.ok && parsed.doc.elements[1]).toMatchObject({
    startBinding: { elementId: 'box' },
    endBinding: null,
  })
  expect(Object.keys(parsed.ok ? (parsed.doc.files ?? {}) : {})).toEqual(['kept'])
})

test('two accounts may share the same path', async () => {
  const one = await signedIn('same-one')
  const two = await signedIn('same-two')
  await saved(one, 'Untitled.excalidraw', 'mine')
  await saved(two, 'Untitled.excalidraw', 'theirs')
  const first = await published(one, 'Untitled.excalidraw')
  const second = await published(two, 'Untitled.excalidraw')
  expect(second.id).not.toBe(first.id)
})

test('a revoked, an unknown and a malformed id answer the same 404', async () => {
  const account = await signedIn('revoking')
  await saved(account, 'a.excalidraw', 'gone')
  const made = await published(account, 'a.excalidraw')
  const other = await signedIn('other')
  expect((await revoke(other, made.id)).status).toBe(404)
  expect((await revoke(account, made.id)).status).toBe(204)
  expect(await keysOf(made.id)).toHaveLength(0)
  expect((await revoke(account, made.id)).status).toBe(404)

  const bodies = []
  for (const id of [made.id, 'A'.repeat(22), 'short', `${'A'.repeat(21)}.`]) {
    const read = await call(`/api/s/${id}`)
    const reported = await report(id)
    expect([read.status, reported.status]).toEqual([404, 404])
    bodies.push(await read.text(), await reported.text())
  }
  expect(new Set(bodies).size).toBe(1)
  expect(JSON.parse(bodies[0] ?? '')).toMatchObject({ type: 'share_not_found' })

  const next = await published(account, 'a.excalidraw')
  expect(next.id).not.toBe(made.id)
})

test('trashing a drawing does not unpublish it, and a drawing that is not there is not published', async () => {
  const account = await signedIn('trashing')
  await saved(account, 'a.excalidraw', 'still here')
  const made = await published(account, 'a.excalidraw')
  await account.workspace.trash('a.excalidraw')
  expect(await textOf(made.id)).toBe('still here')
  expect(await problemOf(await post(account, 'a.excalidraw'))).toEqual([404, 'not_found'])
})

async function bearer(account: Account, scope: 'read' | 'write') {
  const created = await call('/api/account/tokens', {
    method: 'POST',
    headers: { ...account.headers, 'content-type': 'application/json' },
    body: JSON.stringify({ name: scope, scope }),
  })
  const { token } = (await created.json()) as { token: string }
  return { authorization: `Bearer ${token}` }
}

test('a write token publishes, lists and revokes its account links', async () => {
  const account = await signedIn('agent')
  await saved(account, 'a.excalidraw', 'by token')
  const headers = await bearer(account, 'write')

  const made = (await (
    await call('/api/share?id=a.excalidraw', { method: 'POST', headers })
  ).json()) as Published
  expect(await textOf(made.id)).toBe('by token')
  const list = await call('/api/shares', { headers })
  expect(await list.json()).toMatchObject({ shares: [{ id: made.id }] })
  expect((await call(`/api/shares/${made.id}`, { method: 'DELETE', headers })).status).toBe(204)
  expect((await call(`/api/s/${made.id}`)).status).toBe(404)
})

test('publishing takes a session or a write token, from this origin, never a read token', async () => {
  const account = await signedIn('guarded')
  await saved(account, 'a.excalidraw', 'mine')
  const made = await published(account, 'a.excalidraw')
  const headers = await bearer(account, 'read')
  for (const [method, path] of [
    ['POST', '/api/share?id=a.excalidraw'],
    ['GET', '/api/shares'],
    ['HEAD', '/api/shares'],
    ['DELETE', `/api/shares/${made.id}`],
  ] as const) {
    expect((await call(path, { method, headers })).status).toBe(403)
    expect((await call(path, { method })).status).toBe(401)
  }
  const foreign = await call(`/api/shares/${made.id}`, {
    method: 'DELETE',
    headers: { ...account.headers, origin: 'https://evil.example.com' },
  })
  expect(foreign.status).toBe(403)
  expect(await textOf(made.id)).toBe('mine')
})

test('a report stores a row and logs the link only; the one after the last stores none', async () => {
  const account = await signedIn('reported')
  await saved(account, 'a.excalidraw', 'bad')
  const made = await published(account, 'a.excalidraw')
  warnings.length = 0
  expect((await report(made.id, 'the reason')).status).toBe(202)
  expect(await reportsOf(made.id)).toBe(1)
  expect(warnings).toEqual([['share reported', { 'share.id': made.id }]])
  for (const reason of ['', 'x'.repeat(501), 7]) {
    expect((await report(made.id, reason)).status).toBe(422)
  }
  for (let index = 1; index <= MAX_REPORTS; index++) {
    expect((await report(made.id)).status).toBe(202)
  }
  expect(await reportsOf(made.id)).toBe(MAX_REPORTS)
  expect(warnings).toHaveLength(MAX_REPORTS)
})

test('the link after the last allowed one is refused, also when two race for the last place', async () => {
  const account = await signedIn('many')
  for (let index = 0; index <= MAX_SHARES; index++) {
    await saved(account, `d${index}.excalidraw`, 'x')
  }
  for (let index = 0; index < MAX_SHARES - 1; index++) {
    await published(account, `d${index}.excalidraw`)
  }
  const before = (await objects.list('shares/')).length
  const raced = await Promise.all([
    post(account, `d${MAX_SHARES - 1}.excalidraw`),
    post(account, `d${MAX_SHARES}.excalidraw`),
  ])
  expect(raced.map((response) => response.status).toSorted()).toEqual([200, 409])
  const refused = raced.find((response) => response.status === 409) as Response
  expect(await problemOf(refused)).toEqual([409, 'share_limit'])
  expect(await objects.list('shares/')).toHaveLength(before + 1)
  // A drawing that has its link is still updated at the cap.
  expect((await post(account, 'd0.excalidraw')).status).toBe(200)
})

test("the purger removes the account's rows, reports and objects, and no other's", async () => {
  const gone = await signedIn('purged')
  const kept = await signedIn('kept')
  await saved(gone, 'a.excalidraw', 'gone')
  await saved(kept, 'a.excalidraw', 'kept')
  const removed = await published(gone, 'a.excalidraw')
  const stays = await published(kept, 'a.excalidraw')
  await report(removed.id)

  registerPurger((accountId) => purgeShares({ db: store.db, objects }, accountId))
  await purgeAccount(gone.id)

  const rows = await store.db.execute(
    sql`select count(*)::int as n from basalt_ui_draw.share where account_id = ${gone.id}`,
  )
  expect(Array.from(rows)).toEqual([{ n: 0 }])
  expect(await reportsOf(removed.id)).toBe(0)
  expect(await keysOf(removed.id)).toHaveLength(0)
  expect(await textOf(stays.id)).toBe('kept')
})

test('the sweep keeps what a live link names and removes a day-old object nothing serves', async () => {
  const account = await signedIn('swept')
  await saved(account, 'a.excalidraw', 'live')
  await saved(account, 'b.excalidraw', 'revoked by hand')
  const live = await published(account, 'a.excalidraw')
  const dead = await published(account, 'b.excalidraw')
  // What an operator does: the row alone, the object stays.
  await store.db.execute(
    sql`update basalt_ui_draw.share set revoked_at = now() where id = ${dead.id}`,
  )
  await objects.put('shares/orphan/old.excalidraw', new Uint8Array([1]))
  now += 25 * HOUR
  await objects.put('shares/orphan/young.excalidraw', new Uint8Array([1]))

  await sweepShares({ db: store.db, objects, clock })
  expect(await keysOf(live.id)).toHaveLength(1)
  expect(await keysOf(dead.id)).toHaveLength(0)
  expect(await keysOf('orphan')).toEqual(['shares/orphan/young.excalidraw'])
})

test('a published scene carries only embedded files', () => {
  const urls: unknown[] = ['data:image/png;base64,AA==', 'https://evil.example.com/x.png', 7]
  const doc = {
    ...drawing('x'),
    elements: urls.map((_, index) => ({
      ...drawing('x').elements[0]!,
      id: `i${index}`,
      type: 'image',
      fileId: `f${index}`,
    })),
    files: Object.fromEntries(urls.map((dataURL, index) => [`f${index}`, { dataURL }])),
  } as unknown as DrawingFile
  expect(Object.keys(publicScene(doc).files ?? {})).toEqual(['f0'])
})

test('a share sweep on a table with no row deletes nothing and fails', async () => {
  await store.db.execute(sql`delete from basalt_ui_draw.share`)
  await objects.put('shares/kept/old.excalidraw', new Uint8Array([1]))
  now += 25 * HOUR
  const before = await objects.list('shares/')
  await expect(sweepShares({ db: store.db, objects, clock })).rejects.toThrow('no row')
  expect(await objects.list('shares/')).toEqual(before)
})
