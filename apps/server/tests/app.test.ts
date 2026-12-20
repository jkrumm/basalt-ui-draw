import { createHealth } from 'basalt-server/lifecycle'
import { checkContract } from 'basalt-server/elysia'
import { createMemoryPreviewStore, createMemoryWorkspace } from 'basalt-ui-draw/core'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Auth } from '../src/auth/service.ts'
import { createApp, createHostedApp } from '../src/http/app.ts'
import { OPENAPI_INFO } from '../src/http/openapi.ts'
import type { ShareService } from '../src/share/service.ts'
import type { TokenService } from '../src/tokens/service.ts'

const COMMITTED = fileURLToPath(new URL('../openapi.json', import.meta.url))
const INDEX = '<!doctype html><title>Draw</title>\n'
const drawing = JSON.stringify({ type: 'excalidraw', version: 2, elements: [] })

let dir: string
let app: ReturnType<typeof createApp>

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'draw-server-'))
  await mkdir(join(dir, 'web', 'assets'), { recursive: true })
  await writeFile(join(dir, 'web', 'index.html'), INDEX)
  await writeFile(join(dir, 'web', 'assets', 'app.js'), 'export {}\n')
  await writeFile(join(dir, 'secret.txt'), 'outside the web build')
  app = createApp({
    health: createHealth('test'),
    workspace: createMemoryWorkspace(),
    previews: createMemoryPreviewStore(),
    webDir: join(dir, 'web'),
    allowedHosts: ['draw.internal'],
    port: () => 3000,
    report: () => {},
  })
})

afterAll(() => rm(dir, { recursive: true, force: true }))

type Init = { method?: string; headers?: Record<string, string>; body?: string }

function call(path: string, init: Init = {}) {
  const host = init.headers?.['host'] ?? 'localhost:3000'
  return app.handle(
    new Request(`http://localhost:3000${path}`, { ...init, headers: { ...init.headers, host } }),
  )
}

const problemType = 'application/problem+json'

test('/health and /api/health answer ok with the version', async () => {
  for (const path of ['/health', '/api/health']) {
    const response = await call(path)
    expect([response.status, await response.json()]).toEqual([
      200,
      { status: 'ok', version: 'test', reasons: [] },
    ])
  }
})

test('/api/config says that this server serves a folder', async () => {
  const answer = await call('/api/config')
  expect(await answer.json()).toEqual({ hosted: false, folder: true })
})

test('a drawing is created, refused on a stale base and read back', async () => {
  const save = (query: string) =>
    call(`/api/drawing?id=a.excalidraw${query}`, { method: 'PUT', body: drawing })
  const created = await save('')
  expect(created.status).toBe(200)
  expect(await created.json()).toHaveProperty('rev')
  const stale = await save('&base=stale')
  expect([stale.status, stale.headers.get('content-type')]).toEqual([409, problemType])
  const read = await call('/api/drawing?id=a.excalidraw')
  expect(read.status).toBe(200)
  expect(await read.json()).toMatchObject({ doc: { type: 'excalidraw' } })
})

test('a path of the web app is index.html, and an asset is cached for good', async () => {
  const page = await call('/d/abc')
  expect([page.status, await page.text()]).toEqual([200, INDEX])
  expect(page.headers.get('cache-control')).toBe('no-cache')
  const asset = await call('/assets/app.js')
  expect(await asset.text()).toBe('export {}\n')
  expect(asset.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
})

test('no path leaves the web build', async () => {
  for (const path of ['/..%2fsecret.txt', '/assets/..%2f..%2fsecret.txt', '/%2e%2e/secret.txt']) {
    expect(await (await call(path)).text()).toBe(INDEX)
  }
})

test('an unknown API path is a 404 problem document', async () => {
  const response = await call('/api/nothing')
  expect([response.status, response.headers.get('content-type')]).toEqual([404, problemType])
})

test('a Host that does not name this server is refused', async () => {
  for (const host of [
    'evil.example',
    'evil.example:3000',
    'localhost:4000',
    'evil@localhost:3000',
  ]) {
    expect((await call('/health', { headers: { host } })).status).toBe(403)
  }
  for (const host of ['127.0.0.1:3000', '[::1]:3000', 'draw.internal', 'LocalHost:3000']) {
    expect((await call('/health', { headers: { host } })).status).toBe(200)
  }
})

test('a write from a foreign Origin is refused, one from this origin is not', async () => {
  const post = (origin: string) =>
    call('/api/mkdir', { method: 'POST', headers: { origin }, body: '{"folder":"notes"}' })
  for (const origin of ['http://evil.example', 'http://localhost:4000', 'null']) {
    expect((await post(origin)).status).toBe(403)
  }
  expect((await post('http://localhost:3000')).status).toBe(204)
})

// Hosted mode's routes hold local mode's, so the committed document is its. Nothing here signs a user in.
const hosted = () =>
  createHostedApp({
    health: createHealth('test'),
    webDir: join(dir, 'web'),
    report: () => {},
    auth: {} as Auth,
    tokens: {} as TokenService,
    usageOf: () => Promise.reject(new Error('no store')),
    isAllowed: () => false,
    origin: 'https://draw.example.com',
    signup: 'allowlist',
    workspaceFor: () => createMemoryWorkspace(),
    shares: {} as ShareService,
    log: { warn: () => {} },
  })

test('openapi: /api/openapi.json equals the committed document', async () => {
  const write = process.env['WRITE_OPENAPI'] === '1'
  const full = hosted()
  expect(await checkContract({ app: full, ...OPENAPI_INFO, file: COMMITTED, write })).toEqual([])
  const served = await (await full.handle(new Request('http://localhost/api/openapi.json'))).json()
  expect(served).toEqual(await Bun.file(COMMITTED).json())
  // The generator drops a schema it cannot read without a word, so the two non-JSON answers are named.
  const answer = (type: string) => ({ responses: { 200: { content: { [type]: {} } } } })
  expect(served).toMatchObject({
    paths: {
      '/api/watch': { get: answer('text/event-stream') },
      '/api/preview': { get: answer('image/*') },
    },
  })
})
