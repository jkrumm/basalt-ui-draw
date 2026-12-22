// One Web-standard function per route: a Request in, a Response out. The Elysia plugin (routes.ts) only wires
// them, so any server that speaks Request and Response can serve a Workspace the same way.

import {
  MAX_DRAWING_BYTES,
  PREVIEW_TYPES,
  WorkspaceError,
  assertDrawingId,
  parseDrawing,
} from '../core/index.js'
import type {
  DrawingProblem,
  PreviewFormat,
  PreviewStore,
  PreviewType,
  Workspace,
  WorkspaceErrorCode,
} from '../core/index.js'
import { SSE_HEARTBEAT_MS, eventStream } from './sse.js'

export interface HandlerContext {
  workspace: Workspace
  previews?: PreviewStore | undefined
  request: Request
  url: URL
  /** The largest drawing body `PUT /drawing` takes; default `MAX_BODY_BYTES`. */
  maxBodyBytes?: number | undefined
  /** How often `/watch` sends a comment line; default 5000. */
  heartbeatMs?: number | undefined
}

export type Handler = (ctx: HandlerContext) => Promise<Response>

/** 5 MiB: the largest drawing a save takes. */
export const MAX_BODY_BYTES: number = MAX_DRAWING_BYTES
/** 2 MiB: the largest preview image. */
export const MAX_PREVIEW_BYTES = 2_097_152
/** The largest JSON body of the small POST routes. */
const MAX_COMMAND_BYTES = 65_536
/** A scene is the 14-character hash `sceneHash` makes; the file store keeps no other length. */
const SCENE_RE = /^[0-9a-f]{14}$/
/** A served preview loads nothing, runs nothing and is sandboxed; an SVG's own inline styles still apply. */
const PREVIEW_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox"

export const PROBLEM_CONTENT_TYPE = 'application/problem+json'

const TITLES: Record<number, string> = {
  400: 'Bad Request',
  404: 'Not Found',
  409: 'Conflict',
  413: 'Content Too Large',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Content',
}

/**
 * An `application/problem+json` response: `{ type, title, status, detail }` and any `extra` fields. Not basalt-server's
 * `problemResponse`: it has no extra members (a conflict's `rev` and `doc`, a 422's `problems`; basalt-server
 * issue_9035) and this package does not depend on basalt-server.
 */
export function problem(
  status: number,
  type: string,
  title: string,
  detail: string,
  extra: Record<string, unknown> = {},
): Response {
  return new Response(JSON.stringify({ type, title, status, detail, ...extra }), {
    status,
    headers: { 'content-type': PROBLEM_CONTENT_TYPE },
  })
}

function refuse(status: number, type: string, detail: string, extra?: Record<string, unknown>) {
  return problem(status, type, TITLES[status] ?? 'Error', detail, extra)
}

const STATUS_OF: Record<WorkspaceErrorCode, number> = {
  'not-found': 404,
  exists: 409,
  'invalid-id': 400,
  'invalid-file': 422,
  quota: 413,
}

/** A WorkspaceError as its problem; `not-found` becomes the code `not_found`. */
export function problemOf(error: WorkspaceError): Response {
  return refuse(STATUS_OF[error.code], error.code.replaceAll('-', '_'), error.message)
}

function json(value: unknown, status = 200): Response {
  return Response.json(value, { status })
}

function noContent(): Response {
  return new Response(null, { status: 204 })
}

/** A refusal is thrown as a Response and returned here; a WorkspaceError becomes its problem. */
function guarded(handler: Handler): Handler {
  return async (ctx) => {
    try {
      return await handler(ctx)
    } catch (error) {
      if (error instanceof Response) return error
      if (error instanceof WorkspaceError) return problemOf(error)
      throw error
    }
  }
}

function param(url: URL, name: string): string {
  const value = url.searchParams.get(name)
  if (value === null) throw refuse(400, 'bad_request', `the query names no ${name}`)
  return value
}

function drawingId(url: URL, name = 'id'): string {
  const id = param(url, name)
  assertDrawingId(id)
  return id
}

function tooLarge(limit: number): Response {
  return refuse(413, 'too_large', `the body is larger than ${limit} bytes`)
}

/** The body's bytes, refused with 413 when they pass `limit`. */
async function readBody(request: Request, limit: number): Promise<Uint8Array> {
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (declared > limit) throw tooLarge(limit)
  // A body without a length is read whole, up to the server's own cap, then measured.
  const bytes = new Uint8Array(await request.arrayBuffer())
  if (bytes.byteLength > limit) throw tooLarge(limit)
  return bytes
}

/** A small JSON object body whose `keys` are all strings. */
async function command<K extends string>(
  request: Request,
  keys: readonly K[],
): Promise<Record<K, string>> {
  const text = new TextDecoder().decode(await readBody(request, MAX_COMMAND_BYTES))
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw refuse(400, 'bad_request', 'the body is not JSON')
  }
  if (typeof value !== 'object' || value === null) {
    throw refuse(400, 'bad_request', 'the body is not a JSON object')
  }
  const record = value as Record<string, unknown>
  for (const key of keys) {
    if (typeof record[key] !== 'string') {
      throw refuse(400, 'bad_request', `the body's ${key} is not a string`)
    }
  }
  return record as Record<K, string>
}

/** `GET /drawings?folder&trash=1`: the `Listing`. */
export const listDrawings: Handler = guarded(async ({ workspace, url }) => {
  const folder = url.searchParams.get('folder')
  const trash = url.searchParams.get('trash') === '1'
  return json(await workspace.list(folder === null ? { trash } : { folder, trash }))
})

/** `GET /drawing?id`: `{ doc, rev }`. */
export const readDrawing: Handler = guarded(async ({ workspace, url }) =>
  json(await workspace.read(drawingId(url))),
)

/** `PUT /drawing?id&base`: `{ rev }`; 409 `conflict` with the stored `rev` and `doc` on a stale base. */
export const saveDrawing: Handler = guarded(async ({ workspace, request, url, maxBodyBytes }) => {
  const id = drawingId(url)
  // `base=` with no value is a create, as is no `base` at all.
  const base = url.searchParams.get('base') || null
  const bytes = await readBody(request, maxBodyBytes ?? MAX_BODY_BYTES)
  const parsed = parseDrawing(new TextDecoder().decode(bytes))
  if (!parsed.ok) {
    const problems: DrawingProblem[] = parsed.problems
    return refuse(422, 'invalid_drawing', `${id} is not a valid drawing`, { problems })
  }
  const result = await workspace.save(id, parsed.doc, base)
  if (result.ok) return json({ rev: result.rev })
  const { rev, doc } = result.conflict
  return refuse(409, 'conflict', `${id} changed since ${base ?? 'nothing'}: it is at ${rev}`, {
    rev,
    doc,
  })
})

/** `DELETE /drawing?id`: to the trash, 204. */
export const trashDrawing: Handler = guarded(async ({ workspace, url }) => {
  await workspace.trash(drawingId(url))
  return noContent()
})

/** `POST /restore` `{ id }`: `{ id }` of the restored drawing. */
export const restoreDrawing: Handler = guarded(async ({ workspace, request }) => {
  const { id } = await command(request, ['id'])
  return json({ id: await workspace.restore(id) })
})

/** `POST /move` `{ from, to }`: 204. */
export const moveDrawing: Handler = guarded(async ({ workspace, request }) => {
  const { from, to } = await command(request, ['from', 'to'])
  await workspace.move(from, to)
  return noContent()
})

/** `POST /mkdir` `{ folder }`: 204. */
export const makeFolder: Handler = guarded(async ({ workspace, request }) => {
  const { folder } = await command(request, ['folder'])
  await workspace.mkdir(folder)
  return noContent()
})

/** `GET /history?id&limit`: `{ revisions }`, newest first. */
export const drawingHistory: Handler = guarded(async ({ workspace, url }) => {
  const id = drawingId(url)
  const raw = url.searchParams.get('limit')
  if (raw === null) return json({ revisions: await workspace.history(id) })
  const limit = Number(raw)
  if (!Number.isInteger(limit) || limit < 1) {
    throw refuse(400, 'bad_request', 'limit is a positive integer')
  }
  return json({ revisions: await workspace.history(id, { limit }) })
})

/** `GET /revision?id&rev`: `{ doc }`. */
export const readRevision: Handler = guarded(async ({ workspace, url }) => {
  const id = drawingId(url)
  return json({ doc: await workspace.readRevision(id, param(url, 'rev')) })
})

function previewKey(url: URL): { id: string; scene: string } {
  const id = drawingId(url)
  const scene = param(url, 'scene')
  if (!SCENE_RE.test(scene))
    throw refuse(400, 'bad_request', 'scene is a 14-character lowercase hex hash')
  return { id, scene }
}

function store(previews: PreviewStore | undefined): PreviewStore {
  if (previews === undefined) throw refuse(404, 'not_found', 'this server keeps no previews')
  return previews
}

/** The `format` of the query; absent means 1. */
function previewFormat(url: URL): PreviewFormat {
  const value = url.searchParams.get('format')
  if (value === null || value === '1') return 1
  if (value === '2') return 2
  throw refuse(400, 'bad_request', 'format is 1 or 2')
}

/** `PUT /preview?id&scene&format` with an `image/png` or `image/svg+xml` body up to 2 MiB: 204. */
export const putPreview: Handler = guarded(async ({ previews, request, url }) => {
  const { id, scene } = previewKey(url)
  const format = previewFormat(url)
  const target = store(previews)
  const type = (request.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase()
  const known = PREVIEW_TYPES.find((candidate) => candidate === type)
  if (known === undefined) {
    throw refuse(415, 'unsupported_media_type', `a preview is one of ${PREVIEW_TYPES.join(', ')}`)
  }
  await target.put(id, scene, known, await readBody(request, MAX_PREVIEW_BYTES), format)
  return noContent()
})

/** `GET /preview?id&scene`: the image with its `x-preview-format`, 404 when there is none for that scene. */
export const getPreview: Handler = guarded(async ({ previews, url }) => {
  const { id, scene } = previewKey(url)
  const found = await store(previews).get(id, scene)
  if (found === null) throw refuse(404, 'not_found', `no preview of ${id} for scene ${scene}`)
  const type: PreviewType = found.type
  // An SVG is uploaded by a client: opened on its own, it must not run script in the app's origin.
  return new Response(new Uint8Array(found.bytes), {
    headers: {
      'content-type': type,
      'x-preview-format': String(found.format ?? 1),
      'x-content-type-options': 'nosniff',
      'content-security-policy': PREVIEW_CSP,
    },
  })
})

/** `GET /watch?id`: server-sent events, `ready` first, then `change` `{ id, rev }` per change. */
export const watchDrawing: Handler = guarded(async ({ workspace, request, url, heartbeatMs }) => {
  const id = drawingId(url)
  return eventStream({
    signal: request.signal,
    heartbeatMs: heartbeatMs ?? SSE_HEARTBEAT_MS,
    start: (send) => {
      // Subscribed before `ready` goes out, so no change after `ready` is missed.
      const unsubscribe = workspace.watch(id, (change) => send({ event: 'change', data: change }))
      send({ event: 'ready', data: { id } })
      return unsubscribe
    },
  })
})
