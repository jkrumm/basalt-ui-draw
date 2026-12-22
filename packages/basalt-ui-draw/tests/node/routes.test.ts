import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openapi } from '@elysia/openapi'
import { Elysia } from 'elysia'
import {
  createMemoryPreviewStore,
  createMemoryWorkspace,
  revOf,
  serialiseDrawing,
} from '../../src/core/index.ts'
import type { DrawingFile, Workspace } from '../../src/core/index.ts'
import { drawRoutes } from '../../src/elysia/index.ts'
import { EVENT_MS } from '../setup/budget'
import type { DrawRoutesOptions } from '../../src/elysia/index.ts'

const BASE = 'http://draw.test/api'
const MINIMAL = JSON.parse(
  readFileSync(join(import.meta.dir, '../fixtures/minimal.excalidraw'), 'utf8'),
) as DrawingFile

/** The fixture with every element moved by `n`, so each variant has its own rev. */
function variant(n: number): DrawingFile {
  return { ...MINIMAL, elements: MINIMAL.elements.map((e) => ({ ...e, x: e.x + n })) }
}

function setup(options: Partial<DrawRoutesOptions> = {}) {
  const workspace = createMemoryWorkspace()
  const previews = createMemoryPreviewStore()
  const app = new Elysia().use(openapi()).use(
    drawRoutes({
      workspaceFor: () => workspace,
      previewsFor: () => previews,
      ...options,
    }),
  )
  const call = (method: string, path: string, body?: BodyInit, headers?: HeadersInit) =>
    app.handle(
      new Request(`${BASE}${path}`, { method, body: body ?? null, headers: headers ?? {} }),
    )
  const save = (id: string, doc: unknown, base?: string) =>
    call(
      'PUT',
      `/drawing?id=${encodeURIComponent(id)}${base === undefined ? '' : `&base=${base}`}`,
      JSON.stringify(doc),
      { 'content-type': 'application/json' },
    )
  const post = (path: string, body: unknown) =>
    call('POST', path, JSON.stringify(body), { 'content-type': 'application/json' })
  return { app, workspace, call, save, post }
}

async function problemOf(response: Response) {
  expect(response.headers.get('content-type')).toBe('application/problem+json')
  return (await response.json()) as Record<string, unknown>
}

describe('drawings', () => {
  test('a create answers 200 with the rev of the canonical text', async () => {
    const { save } = setup()
    const response = await save('a/b.excalidraw', MINIMAL)

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ rev: await revOf(serialiseDrawing(MINIMAL)) })
  })

  test('a save on a stale base answers 409 conflict with the stored rev and doc', async () => {
    const { save } = setup()
    const first = (await (await save('a/b.excalidraw', MINIMAL)).json()) as { rev: string }
    const second = (await (await save('a/b.excalidraw', variant(1), first.rev)).json()) as {
      rev: string
    }

    const response = await save('a/b.excalidraw', variant(2), first.rev)

    expect(response.status).toBe(409)
    const body = await problemOf(response)
    expect(body['type']).toBe('conflict')
    expect(body['status']).toBe(409)
    expect(body['rev']).toBe(second.rev)
    expect(body['doc']).toEqual(variant(1))
  })

  test('an empty base creates like an absent one', async () => {
    const { call } = setup()

    const response = await call('PUT', '/drawing?id=e.excalidraw&base=', JSON.stringify(MINIMAL))

    expect(response.status).toBe(200)
  })

  test('a create over an existing drawing is a conflict too', async () => {
    const { save } = setup()
    await save('a.excalidraw', MINIMAL)

    const response = await save('a.excalidraw', variant(1))

    expect(response.status).toBe(409)
    expect((await problemOf(response))['type']).toBe('conflict')
  })

  test('GET /drawing reads back what was saved, an id with slashes in the query', async () => {
    const { save, call } = setup()
    const { rev } = (await (await save('x/y/z.excalidraw', MINIMAL)).json()) as { rev: string }

    const response = await call('GET', '/drawing?id=x/y/z.excalidraw')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ doc: MINIMAL, rev })
  })

  test('an id that climbs out answers 400 invalid_id', async () => {
    const { call, save } = setup()

    const read = await call('GET', '/drawing?id=../x.excalidraw')
    expect(read.status).toBe(400)
    expect((await problemOf(read))['type']).toBe('invalid_id')
    expect((await save('../x.excalidraw', MINIMAL)).status).toBe(400)
  })

  test('DELETE answers 204, then GET 404 not_found, and restore brings it back', async () => {
    const { save, call, post } = setup()
    await save('t.excalidraw', MINIMAL)

    const deleted = await call('DELETE', '/drawing?id=t.excalidraw')
    expect(deleted.status).toBe(204)
    const gone = await call('GET', '/drawing?id=t.excalidraw')
    expect(gone.status).toBe(404)
    expect((await problemOf(gone))['type']).toBe('not_found')
    const trash = (await (await call('GET', '/drawings?trash=1')).json()) as {
      drawings: { id: string }[]
    }
    expect(trash.drawings.map((d) => d.id)).toEqual(['t.excalidraw'])

    const restored = await post('/restore', { id: 't.excalidraw' })
    expect(restored.status).toBe(200)
    expect(await restored.json()).toEqual({ id: 't.excalidraw' })
    expect((await call('GET', '/drawing?id=t.excalidraw')).status).toBe(200)
  })

  test('history lists three revs after three saves, and each revision reads back', async () => {
    const { save, call } = setup()
    const revs: string[] = []
    for (const n of [0, 1, 2]) {
      // oxlint-disable-next-line no-await-in-loop -- each save is based on the one before
      const response = await save('h.excalidraw', variant(n), revs.at(-1))
      revs.push(((await response.json()) as { rev: string }).rev)
    }

    const history = (await (await call('GET', '/history?id=h.excalidraw')).json()) as {
      revisions: { rev: string }[]
    }
    expect(history.revisions.map((r) => r.rev)).toEqual(revs.toReversed())
    const limited = (await (await call('GET', '/history?id=h.excalidraw&limit=2')).json()) as {
      revisions: unknown[]
    }
    expect(limited.revisions).toHaveLength(2)
    expect((await call('GET', '/history?id=h.excalidraw&limit=0')).status).toBe(400)

    const old = await call('GET', `/revision?id=h.excalidraw&rev=${revs[0]}`)
    expect(await old.json()).toEqual({ doc: variant(0) })
  })

  test('mkdir and move show in the listing', async () => {
    const { save, call, post } = setup()
    await save('a.excalidraw', MINIMAL)

    expect((await post('/mkdir', { folder: 'empty' })).status).toBe(204)
    expect((await post('/move', { from: 'a.excalidraw', to: 'f/a.excalidraw' })).status).toBe(204)

    const listing = await (await call('GET', '/drawings')).json()
    expect(listing).toMatchObject({ folders: ['empty', 'f'], drawings: [{ id: 'f/a.excalidraw' }] })
    const inFolder = (await (await call('GET', '/drawings?folder=f')).json()) as {
      drawings: unknown[]
    }
    expect(inFolder.drawings).toHaveLength(1)
    const clash = await post('/move', { from: 'f/a.excalidraw', to: 'f/a.excalidraw.x' })
    expect(clash.status).toBe(400)
    expect((await post('/move', { from: 'f/a.excalidraw' })).status).toBe(400)
  })

  test('a 6 MB body answers 413 too_large', async () => {
    const { save } = setup()
    const big = { ...MINIMAL, appState: { pad: 'x'.repeat(6 * 1024 * 1024) } }

    const response = await save('big.excalidraw', big)

    expect(response.status).toBe(413)
    expect((await problemOf(response))['type']).toBe('too_large')
  })

  test('a body without elements answers 422 invalid_drawing with its problems', async () => {
    const { save } = setup()

    const response = await save('bad.excalidraw', { type: 'excalidraw', version: 2 })

    expect(response.status).toBe(422)
    const body = await problemOf(response)
    expect(body['type']).toBe('invalid_drawing')
    expect(body['problems']).toEqual([{ path: 'elements', message: 'elements must be an array' }])
  })

  test('a thrown Response of workspaceFor is answered as it is', async () => {
    const { call } = setup({
      workspaceFor: (): Workspace => {
        throw new Response('sign in', { status: 401 })
      },
    })

    const response = await call('GET', '/drawings')

    expect(response.status).toBe(401)
    expect(await response.text()).toBe('sign in')
  })
})

describe('previews', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>'

  test('a PUT then GET round trip, and a missing one is 404', async () => {
    const { call } = setup()

    const put = await call('PUT', '/preview?id=a/b.excalidraw&scene=00ab12cd34ef56', svg, {
      'content-type': 'image/svg+xml',
    })
    expect(put.status).toBe(204)
    const got = await call('GET', '/preview?id=a/b.excalidraw&scene=00ab12cd34ef56')
    expect(got.status).toBe(200)
    expect(got.headers.get('content-type')).toBe('image/svg+xml')
    expect(got.headers.get('x-content-type-options')).toBe('nosniff')
    expect(got.headers.get('content-security-policy')).toContain('sandbox')
    expect(await got.text()).toBe(svg)

    const missing = await call('GET', '/preview?id=a/b.excalidraw&scene=ffffffffffffff')
    expect(missing.status).toBe(404)
    expect((await problemOf(missing))['type']).toBe('not_found')
  })

  test('the GET answers the format of the PUT, 1 without one, and another value is 400', async () => {
    const { call } = setup()
    const path = '/preview?id=a.excalidraw&scene=00ab12cd34ef56'
    const put = (query: string) =>
      call('PUT', `${path}${query}`, svg, { 'content-type': 'image/svg+xml' })
    const format = async () => (await call('GET', path)).headers.get('x-preview-format')

    await put('&format=2')
    expect(await format()).toBe('2')
    await put('')
    expect(await format()).toBe('1')
    expect((await put('&format=3')).status).toBe(400)
  })

  test('a scene that is not the 14-character hash is 400, before the store', async () => {
    const { call } = setup()

    const response = await call('PUT', '/preview?id=a.excalidraw&scene=00ab12cd34ef5600ab12', 'x', {
      'content-type': 'image/svg+xml',
    })

    expect(response.status).toBe(400)
    expect((await problemOf(response))['type']).toBe('bad_request')
  })

  test('another type is 415 and an image over 2 MB is 413', async () => {
    const { call } = setup()

    const text = await call('PUT', '/preview?id=a.excalidraw&scene=01000000000000', 'x', {
      'content-type': 'text/plain',
    })
    expect(text.status).toBe(415)
    const big = await call(
      'PUT',
      '/preview?id=a.excalidraw&scene=01000000000000',
      new Uint8Array(2_097_153),
      {
        'content-type': 'image/png',
      },
    )
    expect(big.status).toBe(413)
  })

  test('without a preview store the preview routes answer 404', async () => {
    const workspace = createMemoryWorkspace()
    const app = new Elysia().use(drawRoutes({ workspaceFor: () => workspace }))

    const response = await app.handle(
      new Request(`${BASE}/preview?id=a.excalidraw&scene=01000000000000`),
    )

    expect(response.status).toBe(404)
  })
})

describe('/watch', () => {
  const decoder = new TextDecoder()

  /** Reads until a whole frame (ending in a blank line) is buffered, then returns it. */
  function frames(body: ReadableStream<Uint8Array>) {
    const reader = body.getReader()
    let buffer = ''
    const next = async (): Promise<string> => {
      for (;;) {
        const end = buffer.indexOf('\n\n')
        if (end >= 0) {
          const frame = buffer.slice(0, end)
          buffer = buffer.slice(end + 2)
          return frame
        }
        // oxlint-disable-next-line no-await-in-loop -- one chunk after the other
        const { done, value } = await reader.read()
        if (done) throw new Error('the stream ended')
        buffer += decoder.decode(value, { stream: true })
      }
    }
    return { next, cancel: () => reader.cancel() }
  }

  test('ready first, then a change with the new rev, not a heartbeat later', async () => {
    const { app, save } = setup({ heartbeatMs: 60_000 })
    const created = (await (await save('w.excalidraw', MINIMAL)).json()) as { rev: string }
    const abort = new AbortController()

    const response = await app.handle(
      new Request(`${BASE}/watch?id=w.excalidraw`, { signal: abort.signal }),
    )
    expect(response.headers.get('content-type')).toBe('text/event-stream')
    expect(response.headers.get('cache-control')).toBe('no-cache, no-transform')
    expect(response.headers.get('x-accel-buffering')).toBe('no')
    const stream = frames(response.body as ReadableStream<Uint8Array>)
    expect(await stream.next()).toStartWith('event: ready\n')

    const saved = (await (await save('w.excalidraw', variant(1), created.rev)).json()) as {
      rev: string
    }
    const started = performance.now()
    const frame = await stream.next()

    expect(performance.now() - started).toBeLessThan(EVENT_MS)
    expect(frame).toBe(
      `event: change\ndata: ${JSON.stringify({ id: 'w.excalidraw', rev: saved.rev })}`,
    )
    abort.abort()
    await stream.cancel()
  })

  test('a comment line arrives every heartbeatMs', async () => {
    const { app } = setup({ heartbeatMs: 50 })

    const response = await app.handle(new Request(`${BASE}/watch?id=w.excalidraw`))
    const stream = frames(response.body as ReadableStream<Uint8Array>)

    expect(await stream.next()).toStartWith('event: ready')
    expect(await stream.next()).toStartWith(':')
    await stream.cancel()
  })

  test('an invalid id answers 400 before any stream', async () => {
    const { call } = setup()

    const response = await call('GET', '/watch?id=../x.excalidraw')

    expect(response.status).toBe(400)
    expect((await problemOf(response))['type']).toBe('invalid_id')
  })
})

test('the OpenAPI document lists every route under the draw tag', async () => {
  const { app } = setup()
  const doc = (await (await app.handle(new Request('http://draw.test/openapi/json'))).json()) as {
    paths: Record<string, Record<string, { tags?: string[]; responses?: Record<string, unknown> }>>
  }
  const routes = [
    ['get', '/api/drawings'],
    ['get', '/api/drawing'],
    ['put', '/api/drawing'],
    ['delete', '/api/drawing'],
    ['post', '/api/restore'],
    ['post', '/api/move'],
    ['post', '/api/mkdir'],
    ['get', '/api/history'],
    ['get', '/api/revision'],
    ['put', '/api/preview'],
    ['get', '/api/preview'],
    ['get', '/api/watch'],
  ] as const

  for (const [method, path] of routes) {
    expect(doc.paths[path]?.[method]?.tags).toEqual(['draw'])
  }
  expect(doc.paths['/api/drawing']?.['put']?.responses).toHaveProperty('409')
})

describe('OpenAPI', () => {
  type Operation = Record<string, unknown> & { tags: string[]; summary: string }

  async function answersOf(options: Partial<DrawRoutesOptions>) {
    const { app } = setup(options)
    const response = await app.handle(new Request('http://draw.test/openapi/json'))
    const { paths } = (await response.json()) as {
      paths: Record<
        string,
        { get: { responses: Record<string, { content: Record<string, unknown> }> } }
      >
    }
    const types = (path: string) =>
      Object.fromEntries(
        Object.entries(paths[path]?.get.responses ?? {}).map(([status, { content }]) => [
          status,
          Object.keys(content),
        ]),
      )
    return { preview: types('/api/preview'), watch: types('/api/watch') }
  }

  test('the preview image and the change stream are listed under their media types', async () => {
    const problem = ['application/problem+json']

    expect(await answersOf({})).toEqual({
      preview: { 200: ['image/png', 'image/svg+xml'], 400: problem, 404: problem },
      watch: { 200: ['text/event-stream'], 400: problem },
    })
  })

  test('mediaTypes: false lists both as response schemas', async () => {
    const json = ['application/json']

    expect(await answersOf({ mediaTypes: false })).toEqual({
      preview: { 200: json, 400: json, 404: json },
      watch: { 200: json, 400: json },
    })
  })

  async function operations(options: Partial<DrawRoutesOptions>): Promise<Operation[]> {
    const { app } = setup(options)
    const response = await app.handle(new Request('http://draw.test/openapi/json'))
    const { paths } = (await response.json()) as {
      paths: Record<string, Record<string, Operation>>
    }
    return Object.values(paths).flatMap((item) => Object.values(item))
  }

  test('without options every operation is tagged draw and names no security', async () => {
    const all = await operations({})

    expect(all).toHaveLength(12)
    for (const operation of all) {
      expect(operation.tags).toEqual(['draw'])
      expect(operation).not.toHaveProperty('security')
    }
  })

  test("the host's tags, description and security are on every operation", async () => {
    const all = await operations({
      prefix: '/draw',
      tags: ['Draw'],
      detail: { description: 'The drawings of the account' },
      security: [{ bearer: [] }],
    })

    expect(all).toHaveLength(12)
    for (const operation of all) {
      expect(operation).toMatchObject({
        tags: ['Draw'],
        description: 'The drawings of the account',
        security: [{ bearer: [] }],
      })
      expect(operation.summary).toBeString()
    }
    expect(all.filter((operation) => 'requestBody' in operation)).toHaveLength(5)
  })
})
