// A Workspace over the routes of the Elysia plugin (src/elysia): the app, the CLI and a consumer's dashboard
// read and write a server the way they read and write a folder, and pass the same conformance cases.
// The change stream is /watch, read with fetch so a bearer header works; it reconnects with a backoff and
// reads the drawing once after a gap, so a change missed while offline is still reported.

import { serialiseDrawing, validateDrawing } from '../core/format.js'
import type { DrawingFile } from '../core/format.js'
import { WorkspaceError, assertDrawingId } from '../core/workspace.js'
import type {
  Change,
  DrawingId,
  Listing,
  Rev,
  RevisionEntry,
  SaveResult,
  Workspace,
  WorkspaceErrorCode,
} from '../core/workspace.js'
import { connectionOf } from './connection.js'
import { openEventStream } from './sse-client.js'
import type { FetchLike, SseEvent } from './sse-client.js'

type HeaderMap = Record<string, string>

export interface HttpWorkspaceOptions {
  /** The server's origin, such as `https://draw.example.com`; empty for the page's own origin. */
  baseUrl: string
  /** Where the routes are mounted; default `/api`. */
  prefix?: string
  /** Default: the global `fetch`. */
  fetch?: FetchLike
  /** Sent with every request; a function is called for every request, so a bearer token can change. */
  headers?: HeaderMap | (() => HeaderMap | Promise<HeaderMap>)
  /** Send cookies (`credentials: 'include'`), for a cookie session. */
  cookies?: boolean
  /**
   * A watch connection that stays silent this long, its answer included, is ended and reopened; default 30 s,
   * 0 turns it off. The package's server sends a heartbeat every 5 s; set 0 for a server with `heartbeatMs: 0`.
   */
  idleMs?: number
}

export interface HttpWorkspace extends Workspace {
  /** Stops every watcher: aborts its request and clears its reconnect timer. */
  close(): void
}

export const RECONNECT_MIN_MS = 1000
export const RECONNECT_MAX_MS = 30_000

const CODES: Record<string, WorkspaceErrorCode> = {
  not_found: 'not-found',
  exists: 'exists',
  invalid_id: 'invalid-id',
  invalid_file: 'invalid-file',
  invalid_drawing: 'invalid-file',
  quota: 'quota',
  too_large: 'quota',
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function query(values: Record<string, string | undefined>): string {
  const parts = Object.entries(values)
    .filter((entry): entry is [string, string] => entry[1] !== undefined)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
  return parts.length === 0 ? '' : `?${parts.join('&')}`
}

/** The drawing of an answer, checked: a server that sends a broken one is an `invalid-file`. */
function drawingOf(value: unknown, what: string): DrawingFile {
  const problems = validateDrawing(value)
  if (problems.length > 0) {
    const first = problems[0]
    throw new WorkspaceError('invalid-file', `${what}: ${first?.path} ${first?.message}`)
  }
  return value as DrawingFile
}

/** The 409 of a stale save, carried out of `request` to `save`. */
class ConflictError extends Error {
  constructor(
    readonly rev: Rev,
    readonly doc: unknown,
  ) {
    super('conflict')
  }
}

export function createHttpWorkspace(options: HttpWorkspaceOptions): HttpWorkspace {
  const { base, send, credentials, headersOf } = connectionOf(options)
  const stops = new Set<() => void>()

  /** One request; a non-2xx answer is thrown as the error its problem document names. */
  const request = async (
    method: string,
    path: string,
    init: { body?: string; signal?: AbortSignal } = {},
  ): Promise<Response> => {
    const headers = new Headers(await headersOf())
    if (init.body !== undefined) headers.set('content-type', 'application/json')
    const response = await send(`${base}${path}`, {
      method,
      headers,
      ...(init.body === undefined ? {} : { body: init.body }),
      ...(init.signal === undefined ? {} : { signal: init.signal }),
      ...(credentials === undefined ? {} : { credentials }),
    })
    if (!response.ok) throw await failure(method, path, response)
    return response
  }

  const json = async (response: Response, what: string): Promise<Record<string, unknown>> => {
    const body: unknown = await response.json().catch(() => undefined)
    if (!isRecord(body)) throw new Error(`${what}: the answer is not a JSON object`)
    return body
  }

  const command = (path: string, body: unknown): Promise<Response> =>
    request('POST', path, { body: JSON.stringify(body) })

  const list: Workspace['list'] = async (listOptions = {}) => {
    const response = await request(
      'GET',
      `/drawings${query({ folder: listOptions.folder, trash: listOptions.trash === true ? '1' : undefined })}`,
    )
    return (await json(response, 'list')) as unknown as Listing
  }

  const read: Workspace['read'] = async (id) => {
    assertDrawingId(id)
    const body = await json(await request('GET', `/drawing${query({ id })}`), 'read')
    return { doc: drawingOf(body['doc'], id), rev: String(body['rev']) }
  }

  const save: Workspace['save'] = async (id, doc, baseRev) => {
    assertDrawingId(id)
    const body = serialiseDrawing(doc)
    try {
      const response = await request(
        'PUT',
        `/drawing${query({ id, base: baseRev ?? undefined })}`,
        { body },
      )
      return { ok: true, rev: String((await json(response, 'save'))['rev']) } satisfies SaveResult
    } catch (error) {
      if (error instanceof ConflictError) {
        return {
          ok: false,
          conflict: { rev: error.rev, doc: drawingOf(error.doc, id) },
        } satisfies SaveResult
      }
      throw error
    }
  }

  const move: Workspace['move'] = async (from, to) => {
    assertDrawingId(from)
    assertDrawingId(to)
    await command('/move', { from, to })
  }

  const mkdir: Workspace['mkdir'] = async (folder) => {
    await command('/mkdir', { folder })
  }

  const trash: Workspace['trash'] = async (id) => {
    assertDrawingId(id)
    await request('DELETE', `/drawing${query({ id })}`)
  }

  const restore: Workspace['restore'] = async (id) => {
    assertDrawingId(id)
    return String((await json(await command('/restore', { id }), 'restore'))['id'])
  }

  const history: Workspace['history'] = async (id, historyOptions = {}) => {
    assertDrawingId(id)
    const limit = historyOptions.limit === undefined ? undefined : String(historyOptions.limit)
    const body = await json(await request('GET', `/history${query({ id, limit })}`), 'history')
    return body['revisions'] as RevisionEntry[]
  }

  const readRevision: Workspace['readRevision'] = async (id, rev) => {
    assertDrawingId(id)
    const body = await json(await request('GET', `/revision${query({ id, rev })}`), 'readRevision')
    return drawingOf(body['doc'], `${id} at ${rev}`)
  }

  /** The rev of `id` now; null when it is gone, undefined when it cannot be told. */
  const currentRev = async (
    id: DrawingId,
    signal: AbortSignal,
  ): Promise<Rev | null | undefined> => {
    try {
      const body = await json(await request('GET', `/drawing${query({ id })}`, { signal }), 'read')
      return String(body['rev'])
    } catch (error) {
      if (error instanceof WorkspaceError && error.code === 'not-found') return null
      return undefined
    }
  }

  const watch: Workspace['watch'] = (id, onChange) => {
    assertDrawingId(id)
    const controller = new AbortController()
    const { signal } = controller
    let timer: ReturnType<typeof setTimeout> | undefined
    let wait = RECONNECT_MIN_MS
    let last: Rev | null | undefined
    let changes = 0
    let lost = false

    const report = (rev: Rev | null): void => {
      if (signal.aborted) return
      last = rev
      try {
        onChange({ id, rev } satisfies Change)
      } catch (error) {
        // A throwing listener must not end the stream; the error still surfaces as an unhandled one.
        queueMicrotask(() => {
          throw error
        })
      }
    }

    const catchUp = async (connection: AbortController): Promise<void> => {
      const seen = changes
      const rev = await currentRev(id, signal)
      if (signal.aborted) return
      if (rev === undefined) {
        // The gap is not closed: drop this connection so the next one reads again.
        lost = true
        connection.abort()
        return
      }
      // A change since the read began is newer than the read.
      if (changes !== seen || rev === last) return
      report(rev)
    }

    const onEvent = (event: SseEvent): void => {
      wait = RECONNECT_MIN_MS
      if (event.event !== 'change') return
      let data: unknown
      try {
        data = JSON.parse(event.data)
      } catch {
        return
      }
      if (!isRecord(data) || data['id'] !== id) return
      const rev = data['rev']
      if (typeof rev !== 'string' && rev !== null) return
      changes++
      report(rev)
    }

    const connect = async (): Promise<void> => {
      timer = undefined
      const connection = new AbortController()
      const end = (): void => connection.abort()
      signal.addEventListener('abort', end, { once: true })
      try {
        const headers = await headersOf()
        if (signal.aborted) return
        await openEventStream(`${base}/watch${query({ id })}`, {
          fetch: send,
          headers,
          signal: connection.signal,
          ...(options.idleMs === undefined ? {} : { idleMs: options.idleMs }),
          ...(credentials === undefined ? {} : { credentials }),
          onEvent,
          onOpen: () => {
            if (lost) void catchUp(connection)
            lost = false
          },
        })
      } catch {
        // A refused or broken connection is retried like an ended one.
      }
      signal.removeEventListener('abort', end)
      if (signal.aborted) return
      lost = true
      timer = setTimeout(() => void connect(), wait)
      wait = Math.min(wait * 2, RECONNECT_MAX_MS)
    }

    const stop = (): void => {
      controller.abort()
      clearTimeout(timer)
      timer = undefined
      stops.delete(stop)
    }
    stops.add(stop)
    void connect()
    return stop
  }

  return {
    list,
    read,
    save,
    move,
    mkdir,
    trash,
    restore,
    history,
    readRevision,
    watch,
    close: () => {
      for (const stop of stops) stop()
    },
  }
}

async function failure(method: string, path: string, response: Response): Promise<Error> {
  const where = `${method} ${path}: ${response.status} ${response.statusText}`.trimEnd()
  const body: unknown = await response.json().catch(() => undefined)
  if (!isRecord(body) || typeof body['type'] !== 'string') return new Error(where)
  const type = body['type']
  if (response.status === 409 && type === 'conflict' && typeof body['rev'] === 'string') {
    return new ConflictError(body['rev'], body['doc'])
  }
  const code = CODES[type]
  const detail = typeof body['detail'] === 'string' ? body['detail'] : type
  return code === undefined ? new Error(`${where}: ${detail}`) : new WorkspaceError(code, detail)
}
