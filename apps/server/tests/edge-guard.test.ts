import { createHealth } from 'basalt-server/lifecycle'
import { recordingTelemetry } from 'basalt-server/test'
import { createMemoryWorkspace } from 'basalt-ui-draw/core'
import { expect, test } from 'bun:test'
import type { Auth } from '../src/auth/service.ts'
import { createHostedApp } from '../src/http/app.ts'
import type { ShareService } from '../src/share/service.ts'
import type { TokenService } from '../src/tokens/service.ts'

const SECRET = 'edge-secret-of-enough-length-0123456789'

const app = createHostedApp({
  health: createHealth('test'),
  webDir: '/nonexistent',
  report: () => {},
  auth: {} as Auth,
  tokens: {} as TokenService,
  usageOf: () => Promise.reject(new Error('no store')),
  isAllowed: () => false,
  origin: 'https://draw.example.com',
  signup: 'allowlist',
  edgeSecret: SECRET,
  workspaceFor: () => createMemoryWorkspace(),
  shares: {} as ShareService,
  log: { warn: () => {} },
})

const call = (path: string, headers: Record<string, string> = {}) =>
  app.handle(new Request(`http://localhost${path}`, { headers }))

test('a request without the edge header is a 403 edge_required, whatever the path', async () => {
  for (const path of ['/api/config', '/api/health', '/api/me', '/']) {
    const response = await call(path)
    expect([path, response.status]).toEqual([path, 403])
    expect(await response.json()).toMatchObject({ type: 'edge_required', status: 403 })
  }
})

test('a wrong edge header is a 403', async () => {
  for (const value of ['wrong', '', SECRET.slice(1), `${SECRET}x`]) {
    expect((await call('/api/config', { 'x-draw-edge': value })).status).toBe(403)
  }
})

test('the right edge header passes to the routes behind it', async () => {
  const headers = { 'x-draw-edge': SECRET }
  expect((await call('/api/config', headers)).status).toBe(200)
  const health = await call('/api/health', headers)
  expect([health.status, await health.json()]).toEqual([
    200,
    { status: 'ok', version: 'test', reasons: [] },
  ])
})

test('/health, the container probe, answers without the header', async () => {
  const response = await call('/health')
  expect([response.status, await response.json()]).toEqual([
    200,
    { status: 'ok', version: 'test', reasons: [] },
  ])
})

test('a refused request is a server span named by a route, as the route-name lint needs', async () => {
  const telemetry = recordingTelemetry()
  try {
    expect((await call('/api/me')).status).toBe(403)
    expect((await call('/somewhere/a-stranger-asked-for')).status).toBe(403)
  } finally {
    telemetry.stop()
  }
  expect(telemetry.spans.map(({ name, attributes }) => [name, attributes['http.route']])).toEqual([
    ['GET /*', '/*'],
    ['GET /*', '/*'],
  ])
})
