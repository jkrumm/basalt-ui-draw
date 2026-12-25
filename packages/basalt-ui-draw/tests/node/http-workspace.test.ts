import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Elysia } from 'elysia'
import {
  WorkspaceError,
  createMemoryWorkspace,
  workspaceConformance,
} from '../../src/core/index.ts'
import type { Change, DrawingFile } from '../../src/core/index.ts'
import { drawRoutes } from '../../src/elysia/index.ts'
import { createHttpWorkspace, openEventStream } from '../../src/http/index.ts'
import type { FetchLike } from '../../src/http/index.ts'

const DAY_MS = 86_400_000
const BASE_URL = 'http://draw.test'
const MINIMAL = JSON.parse(
  readFileSync(join(import.meta.dir, '../fixtures/minimal.excalidraw'), 'utf8'),
) as DrawingFile

function variant(n: number): DrawingFile {
  return { ...MINIMAL, elements: MINIMAL.elements.map((e) => ({ ...e, x: e.x + n })) }
}

/** A fresh server-side memory workspace behind the routes; `fetch` is the app, no socket. */
function server(options: { heartbeatMs?: number } = {}) {
  let offset = 0
  const workspace = createMemoryWorkspace({ now: () => Date.now() + offset })
  const app = new Elysia().use(drawRoutes({ workspaceFor: () => workspace, ...options }))
  const requests: Request[] = []
  const fetch: FetchLike = (input, init) => {
    const request = new Request(input, init)
    requests.push(request)
    return app.handle(request)
  }
  return {
    workspace,
    requests,
    fetch,
    advanceDays: (n: number) => {
      offset += n * DAY_MS
    },
  }
}

const cases = workspaceConformance(() => {
  const { workspace, fetch, advanceDays } = server()
  const client = createHttpWorkspace({ baseUrl: BASE_URL, fetch })
  return {
    workspace: client,
    advanceDays,
    cleanup: () => client.close(),
    outsideWrite: async (id, doc) => {
      const current = await workspace.read(id).catch(() => undefined)
      await workspace.save(id, doc, current?.rev ?? null)
    },
  }
})

describe('the conformance cases', () => {
  for (const c of cases) test(c.name, c.run)
})

/** setTimeout that records its delay and fires only when the test says so. */
function manualTimers() {
  const real = { set: globalThis.setTimeout, clear: globalThis.clearTimeout }
  const pending = new Map<unknown, { run: () => void; ms: number }>()
  const delays: number[] = []
  let next = 0
  globalThis.setTimeout = ((run: () => void, ms?: number) => {
    const handle = { id: ++next }
    pending.set(handle, { run, ms: ms ?? 0 })
    delays.push(ms ?? 0)
    return handle
  }) as unknown as typeof setTimeout
  globalThis.clearTimeout = ((handle: unknown) => {
    pending.delete(handle)
  }) as unknown as typeof clearTimeout
  return {
    delays,
    pending: () => pending.size,
    fire: () => {
      const [handle, timer] = [...pending.entries()][0] ?? []
      if (handle === undefined || timer === undefined) throw new Error('no timer is pending')
      pending.delete(handle)
      timer.run()
    },
    restore: () => {
      globalThis.setTimeout = real.set
      globalThis.clearTimeout = real.clear
    },
  }
}

async function until(condition: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 500 && !condition(); i++) await new Promise((r) => queueMicrotask(() => r(0)))
  for (let i = 0; i < 100 && !condition(); i++) await Bun.sleep(5)
  if (!condition()) throw new Error(`timed out waiting for ${what}`)
}

describe('requests', () => {
  test('a headers function is called once per request', async () => {
    const { fetch, requests, workspace } = server()
    await workspace.save('a.excalidraw', MINIMAL, null)
    let calls = 0
    const client = createHttpWorkspace({
      baseUrl: BASE_URL,
      fetch,
      headers: () => ({ authorization: `Bearer t${++calls}` }),
    })

    await client.read('a.excalidraw')
    await client.list()
    await client.history('a.excalidraw')

    expect(calls).toBe(3)
    expect(requests.map((r) => r.headers.get('authorization'))).toEqual([
      'Bearer t1',
      'Bearer t2',
      'Bearer t3',
    ])
  })

  test('a bad id throws invalid-id without a request', async () => {
    const { fetch, requests } = server()
    const client = createHttpWorkspace({ baseUrl: BASE_URL, fetch })

    await expect(client.read('../x.excalidraw')).rejects.toMatchObject({ code: 'invalid-id' })
    expect(() => client.watch('x.txt', () => undefined)).toThrow(WorkspaceError)
    expect(requests).toHaveLength(0)
  })

  test('ids and values are percent-encoded in the query string', async () => {
    const { fetch, requests, workspace } = server()
    const client = createHttpWorkspace({ baseUrl: BASE_URL, fetch })
    const id = 'a b/c&d=e#f?g ü.excalidraw'
    await workspace.save(id, MINIMAL, null)

    const { rev } = await client.read(id)

    expect(new URL(requests[0]?.url ?? '').searchParams.get('id')).toBe(id)
    expect(await client.history(id, { limit: 1 })).toHaveLength(1)
    expect(rev).toBeString()
  })

  test('a 500 answer throws a plain Error naming the status', async () => {
    const client = createHttpWorkspace({
      baseUrl: BASE_URL,
      fetch: async () => new Response('boom', { status: 500 }),
    })

    const error = await client.list().catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(WorkspaceError)
    expect((error as Error).message).toContain('500')
  })

  test('a problem with an unknown type is a plain Error with its status', async () => {
    const { fetch } = server()
    const client = createHttpWorkspace({ baseUrl: BASE_URL, fetch })

    const error = await client
      .history('a.excalidraw', { limit: 0 })
      .catch((caught: unknown) => caught)

    expect(error).not.toBeInstanceOf(WorkspaceError)
    expect((error as Error).message).toContain('400')
  })

  test('a network error is not a WorkspaceError', async () => {
    const client = createHttpWorkspace({
      baseUrl: BASE_URL,
      fetch: async () => {
        throw new TypeError('offline')
      },
    })

    await expect(client.list()).rejects.toThrow('offline')
  })

  test('a server doc that is no drawing is an invalid-file', async () => {
    const client = createHttpWorkspace({
      baseUrl: BASE_URL,
      fetch: async () => Response.json({ doc: { type: 'nope' }, rev: 'x' }),
    })

    await expect(client.read('a.excalidraw')).rejects.toMatchObject({ code: 'invalid-file' })
  })

  test('cookies: true sets the credentials mode to include', async () => {
    const seen: (RequestCredentials | undefined)[] = []
    const fetch: FetchLike = async (_input, init) => {
      seen.push(init?.credentials)
      return Response.json({ folders: [], drawings: [] })
    }

    await createHttpWorkspace({ baseUrl: BASE_URL, fetch, cookies: true }).list()
    await createHttpWorkspace({ baseUrl: BASE_URL, fetch }).list()

    expect(seen).toEqual(['include', undefined])
  })

  test('a save on an old base carries the stored doc back as a conflict', async () => {
    const { fetch } = server()
    const client = createHttpWorkspace({ baseUrl: BASE_URL, fetch, prefix: '/api' })
    const first = await client.save('a.excalidraw', MINIMAL, null)
    if (!first.ok) throw new Error('create failed')
    await client.save('a.excalidraw', variant(1), first.rev)

    const stale = await client.save('a.excalidraw', variant(2), first.rev)

    expect(stale.ok).toBe(false)
    if (!stale.ok) expect(stale.conflict.doc).toEqual(variant(1))
  })
})

describe('openEventStream', () => {
  function streamOf(chunks: string[]): FetchLike {
    const encoder = new TextEncoder()
    return async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
            controller.close()
          },
        }),
        { headers: { 'content-type': 'text/event-stream' } },
      )
  }

  async function read(chunks: string[]) {
    const events: { event: string; data: string }[] = []
    await openEventStream(`${BASE_URL}/s`, {
      fetch: streamOf(chunks),
      signal: new AbortController().signal,
      onEvent: (event) => events.push(event),
    })
    return events
  }

  test('splits frames on a blank line, across chunks and line endings', async () => {
    const events = await read([
      'event: change\ndata: {"a"',
      ':1}\n\nda',
      'ta: one\r\ndata: two\r\n\r\nevent: x\r',
      '\ndata: y\r\r',
    ])

    expect(events).toEqual([
      { event: 'change', data: '{"a":1}' },
      { event: 'message', data: 'one\ntwo' },
      { event: 'x', data: 'y' },
    ])
  })

  test('ignores comment lines and a frame with no data', async () => {
    const events = await read([': heartbeat\n\nevent: lone\n\n: c\nevent: k\ndata: v\n\n'])

    expect(events).toEqual([{ event: 'k', data: 'v' }])
  })

  test('a non-2xx answer rejects naming the status', async () => {
    const promise = openEventStream(`${BASE_URL}/s`, {
      fetch: async () => new Response('no', { status: 401, statusText: 'Unauthorized' }),
      signal: new AbortController().signal,
      onEvent: () => undefined,
    })

    await expect(promise).rejects.toThrow('401')
  })
})

describe('watch', () => {
  /** A stream that says ready, then stays open until `end()`; the server never sees it. */
  function manualStream() {
    let controller: ReadableStreamDefaultController<Uint8Array> | undefined
    const encoder = new TextEncoder()
    const response = new Response(
      new ReadableStream<Uint8Array>({
        start(c) {
          controller = c
          c.enqueue(encoder.encode('event: ready\ndata: {}\n\n'))
        },
      }),
    )
    return { response, end: () => controller?.close() }
  }

  test('a stream that ends is reopened and a change made during the gap is reported once', async () => {
    const timers = manualTimers()
    try {
      const { workspace, fetch } = server()
      const first = await workspace.save('a.excalidraw', MINIMAL, null)
      if (!first.ok) throw new Error('create failed')
      const dead = manualStream()
      let watches = 0
      const client = createHttpWorkspace({
        baseUrl: BASE_URL,
        idleMs: 0,
        fetch: (input, init) =>
          input.includes('/watch') && watches++ === 0
            ? Promise.resolve(dead.response)
            : fetch(input, init),
      })
      const seen: Change[] = []
      client.watch('a.excalidraw', (change) => seen.push(change))
      await until(() => watches === 1, 'the first stream')

      dead.end()
      await until(() => timers.pending() === 1, 'the reconnect timer')
      const second = await workspace.save('a.excalidraw', variant(1), first.rev)
      if (!second.ok) throw new Error('update failed')
      timers.fire()
      await until(() => seen.length === 1, 'the catch-up')

      expect(seen).toEqual([{ id: 'a.excalidraw', rev: second.rev }])
      expect(timers.delays).toEqual([1000])
      // A later change still arrives on the new stream, and the catch-up reports nothing more.
      const third = await workspace.save('a.excalidraw', variant(2), second.rev)
      if (!third.ok) throw new Error('update failed')
      await until(() => seen.length === 2, 'the change on the new stream')
      expect(seen[1]).toEqual({ id: 'a.excalidraw', rev: third.rev })
      client.close()
    } finally {
      timers.restore()
    }
  })

  test('a failed catch-up read drops the connection so the next one reads again', async () => {
    const timers = manualTimers()
    try {
      const { workspace, fetch } = server()
      const first = await workspace.save('a.excalidraw', MINIMAL, null)
      if (!first.ok) throw new Error('create failed')
      const dead = manualStream()
      let watches = 0
      let reads = 0
      const client = createHttpWorkspace({
        baseUrl: BASE_URL,
        idleMs: 0,
        fetch: (input, init) => {
          if (input.includes('/watch')) {
            return watches++ === 0 ? Promise.resolve(dead.response) : fetch(input, init)
          }
          return reads++ === 0
            ? Promise.resolve(new Response('boom', { status: 500 }))
            : fetch(input, init)
        },
      })
      const seen: Change[] = []
      client.watch('a.excalidraw', (change) => seen.push(change))
      await until(() => watches === 1, 'the first stream')
      dead.end()
      await until(() => timers.pending() === 1, 'the first reconnect timer')
      const second = await workspace.save('a.excalidraw', variant(1), first.rev)
      if (!second.ok) throw new Error('update failed')

      timers.fire()
      await until(() => timers.pending() === 1, 'the retry after the failed read')
      expect(seen).toEqual([])
      timers.fire()
      await until(() => seen.length === 1, 'the second catch-up')

      expect(seen).toEqual([{ id: 'a.excalidraw', rev: second.rev }])
      expect(reads).toBe(2)
      client.close()
    } finally {
      timers.restore()
    }
  })

  test('an unsubscribe while the headers are pending makes no request', async () => {
    let release: (() => void) | undefined
    let requests = 0
    const client = createHttpWorkspace({
      baseUrl: BASE_URL,
      idleMs: 0,
      fetch: async () => {
        requests++
        return new Response(null, { status: 500 })
      },
      headers: () =>
        new Promise((resolve) => {
          release = () => resolve({})
        }),
    })
    const stop = client.watch('a.excalidraw', () => undefined)
    await until(() => release !== undefined, 'the headers call')

    stop()
    release?.()
    await Bun.sleep(20)

    expect(requests).toBe(0)
  })

  test('a gone drawing is reported as rev null after a reconnect', async () => {
    const timers = manualTimers()
    try {
      const { workspace, fetch } = server()
      const first = await workspace.save('a.excalidraw', MINIMAL, null)
      if (!first.ok) throw new Error('create failed')
      const dead = manualStream()
      let watches = 0
      const client = createHttpWorkspace({
        baseUrl: BASE_URL,
        idleMs: 0,
        fetch: (input, init) =>
          input.includes('/watch') && watches++ === 0
            ? Promise.resolve(dead.response)
            : fetch(input, init),
      })
      const seen: Change[] = []
      client.watch('a.excalidraw', (change) => seen.push(change))
      await until(() => watches === 1, 'the first stream')
      dead.end()
      await until(() => timers.pending() === 1, 'the reconnect timer')
      await workspace.trash('a.excalidraw')

      timers.fire()
      await until(() => seen.length === 1, 'the catch-up')

      expect(seen).toEqual([{ id: 'a.excalidraw', rev: null }])
      client.close()
    } finally {
      timers.restore()
    }
  })

  test('a failing connection backs off 1 s, 2 s, 4 s up to 30 s', async () => {
    const timers = manualTimers()
    try {
      let attempts = 0
      const client = createHttpWorkspace({
        baseUrl: BASE_URL,
        idleMs: 0,
        fetch: async () => {
          attempts++
          throw new TypeError('offline')
        },
      })
      client.watch('a.excalidraw', () => undefined)

      for (let round = 1; round <= 8; round++) {
        await until(() => timers.pending() === 1, `the timer of round ${round}`)
        timers.fire()
        await until(() => attempts === round + 1, `attempt ${round + 1}`)
      }

      expect(timers.delays.slice(0, 8)).toEqual([
        1000, 2000, 4000, 8000, 16_000, 30_000, 30_000, 30_000,
      ])
      client.close()
    } finally {
      timers.restore()
    }
  })

  test('the backoff starts over after a frame arrives', async () => {
    const timers = manualTimers()
    try {
      const { fetch } = server()
      const dead = [manualStream(), manualStream()]
      let watches = 0
      let failing = true
      const client = createHttpWorkspace({
        baseUrl: BASE_URL,
        idleMs: 0,
        fetch: (input, init) => {
          if (!input.includes('/watch')) return fetch(input, init)
          const index = watches++
          if (index === 0 && failing) return Promise.reject(new TypeError('offline'))
          const stream = dead[index - 1]
          return stream === undefined ? fetch(input, init) : Promise.resolve(stream.response)
        },
      })
      client.watch('a.excalidraw', () => undefined)
      await until(() => timers.pending() === 1, 'the first timer')
      timers.fire()
      await until(() => watches === 2, 'the second attempt')
      dead[0]?.end()
      await until(() => timers.pending() === 1, 'the second timer')

      // The second attempt got a frame (ready) before it ended, so the wait is 1 s again.
      expect(timers.delays).toEqual([1000, 1000])
      failing = false
      client.close()
    } finally {
      timers.restore()
    }
  })

  test('after the unsubscribe no request is made and no reconnect timer is left', async () => {
    const timers = manualTimers()
    try {
      const { fetch, requests } = server()
      const dead = manualStream()
      let watches = 0
      const client = createHttpWorkspace({
        baseUrl: BASE_URL,
        idleMs: 0,
        fetch: (input, init) =>
          watches++ === 0 ? Promise.resolve(dead.response) : fetch(input, init),
      })
      const stop = client.watch('a.excalidraw', () => undefined)
      await until(() => watches === 1, 'the first stream')
      dead.end()
      await until(() => timers.pending() === 1, 'the reconnect timer')

      stop()

      expect(timers.pending()).toBe(0)
      expect(watches).toBe(1)
      expect(requests).toHaveLength(0)
    } finally {
      timers.restore()
    }
  })

  test('the unsubscribe aborts the open request', async () => {
    const timers = manualTimers()
    try {
      let signal: AbortSignal | undefined
      const stream = manualStream()
      const client = createHttpWorkspace({
        baseUrl: BASE_URL,
        idleMs: 0,
        fetch: async (_input, init) => {
          signal = init?.signal ?? undefined
          return stream.response
        },
      })
      const stop = client.watch('a.excalidraw', () => undefined)
      await until(() => signal !== undefined, 'the request')

      stop()

      expect(signal?.aborted).toBe(true)
      await Bun.sleep(20)
      expect(timers.pending()).toBe(0)
    } finally {
      timers.restore()
    }
  })

  test('close() stops every watcher', async () => {
    const timers = manualTimers()
    try {
      const signals: AbortSignal[] = []
      const client = createHttpWorkspace({
        baseUrl: BASE_URL,
        idleMs: 0,
        fetch: async (_input, init) => {
          if (init?.signal) signals.push(init.signal)
          return manualStream().response
        },
      })
      client.watch('a.excalidraw', () => undefined)
      client.watch('b.excalidraw', () => undefined)
      await until(() => signals.length === 2, 'both requests')

      client.close()

      expect(signals.map((s) => s.aborted)).toEqual([true, true])
      expect(timers.pending()).toBe(0)
    } finally {
      timers.restore()
    }
  })
})

describe('a silent or abandoned stream', () => {
  /** A body that yields only what the test pushes, and says whether its reader cancelled it. */
  function openBody() {
    let controller: ReadableStreamDefaultController<Uint8Array> | undefined
    const state = {
      cancelled: false,
      push: (text: string) => controller?.enqueue(new TextEncoder().encode(text)),
      response: undefined as unknown as Response,
    }
    state.response = new Response(
      new ReadableStream<Uint8Array>({
        start(c) {
          controller = c
        },
        cancel() {
          state.cancelled = true
        },
      }),
    )
    return state
  }

  test('close() cancels the open body of a fetch that drops the signal', async () => {
    const body = openBody()
    let requests = 0
    const client = createHttpWorkspace({
      baseUrl: BASE_URL,
      fetch: async () => {
        requests++
        return body.response
      },
    })
    client.watch('a.excalidraw', () => undefined)
    await until(() => body.response.body?.locked === true, 'the read')

    client.close()

    await until(() => body.cancelled, 'the cancel')
    expect(requests).toBe(1)
  })

  test('a body answered only after close() is cancelled, with no onOpen', async () => {
    const body = openBody()
    let answer: ((response: Response) => void) | undefined
    const controller = new AbortController()
    let opened = 0
    let ended = false
    const stream = openEventStream(`${BASE_URL}/s`, {
      fetch: () =>
        new Promise((resolve) => {
          answer = resolve
        }),
      signal: controller.signal,
      onEvent: () => undefined,
      onOpen: () => opened++,
    }).then(() => {
      ended = true
    })

    controller.abort()
    await until(() => ended, 'the end of the wait')
    answer?.(body.response)

    await until(() => body.cancelled, 'the cancel')
    await stream
    expect(opened).toBe(0)
  })

  for (const [name, first] of [
    ['a body that never yields', () => Promise.resolve(openBody().response)],
    ['a fetch that never answers', () => new Promise<Response>(() => undefined)],
  ] as const) {
    test(`${name} leads to a second connection`, async () => {
      const timers = manualTimers()
      try {
        let watches = 0
        const answers: Promise<Response>[] = []
        const client = createHttpWorkspace({
          baseUrl: BASE_URL,
          fetch: () => {
            watches++
            const answer = first()
            answers.push(answer)
            return answer
          },
        })
        client.watch('a.excalidraw', () => undefined)
        await until(() => watches === 1 && timers.pending() === 1, 'the idle timer')
        if (name === 'a body that never yields') {
          const response = await answers[0]
          await until(() => response?.body?.locked === true, 'the read')
        }
        expect(new Set(timers.delays)).toEqual(new Set([30_000]))

        timers.fire()
        await until(() => timers.delays.includes(1000), 'the reconnect timer')
        timers.fire()
        await until(() => watches === 2, 'the second connection')

        client.close()
        expect(timers.pending()).toBe(0)
      } finally {
        timers.restore()
      }
    })
  }

  test('a silent stream of a fetch that honours the signal resolves', async () => {
    let reading = false
    const stream = openEventStream(`${BASE_URL}/s`, {
      idleMs: 20,
      fetch: async (_input, init) =>
        new Response(
          new ReadableStream({
            start(controller) {
              init?.signal?.addEventListener('abort', () =>
                controller.error(new DOMException('aborted', 'AbortError')),
              )
            },
            pull() {
              reading = true
            },
          }),
        ),
      signal: new AbortController().signal,
      onEvent: () => undefined,
    })

    await expect(stream).resolves.toBeUndefined()
    expect(reading).toBe(true)
  })

  test('heartbeats alone, over more than one idle limit, keep the one connection', async () => {
    const body = openBody()
    let watches = 0
    const client = createHttpWorkspace({
      baseUrl: BASE_URL,
      idleMs: 1000,
      fetch: async () => {
        watches++
        return body.response
      },
    })
    client.watch('a.excalidraw', () => undefined)
    await until(() => watches === 1, 'the stream')

    for (let beat = 0; beat < 15; beat++) {
      await Bun.sleep(100)
      body.push(': heartbeat\n\n')
    }

    expect(body.cancelled).toBe(false)
    expect(watches).toBe(1)
    client.close()
  })

  test('idleMs 0 never reconnects a silent stream', async () => {
    const timers = manualTimers()
    try {
      const body = openBody()
      let watches = 0
      const client = createHttpWorkspace({
        baseUrl: BASE_URL,
        idleMs: 0,
        fetch: async () => {
          watches++
          return body.response
        },
      })
      client.watch('a.excalidraw', () => undefined)
      await until(() => body.response.body?.locked === true, 'the read')

      expect(timers.pending()).toBe(0)
      expect(watches).toBe(1)
      client.close()
    } finally {
      timers.restore()
    }
  })
})
