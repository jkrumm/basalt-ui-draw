import { startTestDatabase } from 'basalt-server/test'
import { afterAll, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ENTRY = fileURLToPath(new URL('../src/main.ts', import.meta.url))
const EDGE = 'test-edge-secret-of-enough-length-0123456789'
const cleanups: (() => unknown)[] = []

afterAll(async () => {
  for (const cleanup of cleanups) await cleanup()
})

/** Only what is listed reaches the process: no variable of the host's, no `.env` file. */
function spawn(env: Record<string, string>) {
  const child = Bun.spawn([process.execPath, '--no-env-file', ENTRY], {
    env,
    stdout: 'pipe',
    stderr: 'pipe',
  })
  cleanups.push(() => child.kill('SIGKILL'))
  return child
}

type Reader = { read(): Promise<{ done: boolean; value?: Uint8Array | undefined }> }

/** The first match of `pattern` on the stream. */
async function read(stream: Reader, pattern: RegExp) {
  const decoder = new TextDecoder()
  let text = ''
  for (;;) {
    const found = pattern.exec(text)
    if (found) return found
    const { value, done } = await stream.read()
    if (done) throw new Error(`the stream ended without ${pattern}: ${text}`)
    text += decoder.decode(value, { stream: true })
  }
}

test('boots on a folder, keeps a quiet watch stream open and exits 0 on SIGTERM with it open', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'draw-boot-'))
  cleanups.push(() => rm(dir, { recursive: true, force: true }))
  const child = spawn({
    PORT: '0',
    DRAW_DIR: join(dir, 'drawings'),
    GIT_SHA: 'smoke',
    DRAW_SSE_HEARTBEAT_MS: '200',
  })
  const line = await read(child.stdout.getReader(), /listening on (http:\S+) \(dev, smoke\)/)
  const base = line[1] ?? ''

  const health = await fetch(`${base}/health`)
  expect([health.status, await health.json()]).toEqual([
    200,
    { status: 'ok', version: 'smoke', reasons: [] },
  ])

  const watch = await fetch(`${base}/api/watch?id=a.excalidraw`)
  const stream = watch.body?.getReader()
  if (!stream) throw new Error('the watch has no body')
  await read(stream, /^event: ready/)
  // Three heartbeats in a row, 200 ms apart: the stream stays open through each quiet stretch. Bun closes a connection
  // quiet for 10 s, and the default heartbeat (5 s) is under that; the test runs the same wiring at a short interval.
  const heartbeats = performance.now()
  await read(stream, /: heartbeat\n\n[^]*: heartbeat\n\n[^]*: heartbeat\n\n/)
  // The default 5 s heartbeat takes 15 s for these three: a boot that ignores the setting fails here, not only slower.
  expect(performance.now() - heartbeats).toBeLessThan(5_000)
  const drained = (async () => {
    try {
      while (!(await stream.read()).done) continue
    } catch {
      // A forced close at the end of the drain is an end too.
    }
  })()

  const began = performance.now()
  child.kill('SIGTERM')
  expect(await child.exited).toBe(0)
  expect(performance.now() - began).toBeLessThan(20_000)
  await drained
}, 60_000)

test('boots hosted mode on an empty database, answers its probe and exits 0 on SIGTERM', async () => {
  const database = await startTestDatabase()
  cleanups.push(() => database.stop())
  const child = spawn({
    PORT: '0',
    GIT_SHA: 'smoke',
    DRAW_MODE: 'hosted',
    DATABASE_URL: database.url,
    BETTER_AUTH_URL: 'https://draw.example.com',
    BETTER_AUTH_SECRET: 'test-secret-of-enough-length-0123456789',
    EDGE_SECRET: EDGE,
    GITHUB_CLIENT_ID: 'client',
    GITHUB_CLIENT_SECRET: 'client-secret',
    // Nothing reaches the bucket at boot: the sweep runs at 03:10 UTC.
    S3_ENDPOINT: 'http://127.0.0.1:1',
    S3_REGION: 'test-region',
    S3_BUCKET: 'bucket',
    S3_KEY_ID: 'key-id',
    S3_APP_KEY: 'app-key',
    S3_PREFIX: 'draw/test/',
  })
  const line = await read(child.stdout.getReader(), /listening on (http:\S+) \(dev, smoke\)/)
  const base = line[1] ?? ''

  // Only the container's probe answers without the Worker's header.
  expect((await fetch(`${base}/health`)).status).toBe(200)
  expect((await fetch(`${base}/api/health`)).status).toBe(403)
  const edge = { headers: { 'x-draw-edge': EDGE } }
  expect((await fetch(`${base}/api/health`, edge)).status).toBe(200)
  expect(await (await fetch(`${base}/api/config`, edge)).json()).toHaveProperty('hosted', true)
  expect((await fetch(`${base}/api/me`, edge)).status).toBe(401)
  // A GET of Better Auth reaches it, past the web build's catch-all.
  expect(await (await fetch(`${base}/api/auth/get-session`, edge)).json()).toBeNull()

  child.kill('SIGTERM')
  expect(await child.exited).toBe(0)
  expect(await new Response(child.stderr).text()).toContain('SIGNUP_ALLOWLIST is empty')
}, 60_000)

test('local mode refuses to bind beyond loopback without DRAW_TRUST_NETWORK', async () => {
  const child = spawn({ PORT: '0', HOST: '0.0.0.0', DRAW_DIR: join(tmpdir(), 'draw-unused') })
  expect(await child.exited).not.toBe(0)
  expect((await new Response(child.stderr).text()).trim()).toBe(
    'boot failed at "env": local mode serves without sign-in: bind 127.0.0.1, or set DRAW_TRUST_NETWORK=1 when a container publishes the port on loopback only',
  )
}, 30_000)
