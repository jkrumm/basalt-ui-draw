// The Elysia plugin: every route of handlers.ts under one prefix, with its schemas, so `@elysia/openapi` lists it
// under the `draw` tag (or the host's `tags`) and an Eden client reads its types. It checks no credentials: the app's
// guard runs first.

import { Elysia, t } from 'elysia'
import type { PreviewStore, Workspace } from '../core/index.js'
import {
  drawingHistory,
  getPreview,
  listDrawings,
  makeFolder,
  moveDrawing,
  PROBLEM_CONTENT_TYPE,
  putPreview,
  readDrawing,
  readRevision,
  restoreDrawing,
  saveDrawing,
  trashDrawing,
  watchDrawing,
} from './handlers.js'
import type { Handler } from './handlers.js'
import {
  ConflictProblem,
  EventStream,
  HistoryAnswer,
  HistoryQuery,
  IdQuery,
  InvalidDrawingProblem,
  ListQuery,
  Listing,
  MkdirBody,
  MoveBody,
  Drawing,
  PreviewImage,
  PreviewQuery,
  PutPreviewQuery,
  Problem,
  ReadAnswer,
  RestoreAnswer,
  RestoreBody,
  RevisionAnswer,
  RevisionQuery,
  SaveAnswer,
  SaveQuery,
} from './schemas.js'

type MaybePromise<T> = T | Promise<T>

export interface DrawRoutesOptions {
  /** The Workspace of this request; may throw a `Response` (a 401, say), which is answered as it is. */
  workspaceFor: (request: Request) => MaybePromise<Workspace>
  /** Where previews are kept; without it the preview routes answer 404. */
  previewsFor?: (request: Request) => MaybePromise<PreviewStore>
  /** Default `/api`. */
  prefix?: string
  /** Default 5242880. */
  maxBodyBytes?: number
  /** Default 5000. */
  heartbeatMs?: number
  /** The OpenAPI tags of every route. Default `['draw']`. */
  tags?: string[]
  /** OpenAPI fields every route carries; each route keeps its own summary and request body. */
  detail?: {
    description?: string
    deprecated?: boolean
    externalDocs?: { url: string; description?: string }
    hide?: boolean
  }
  /**
   * The OpenAPI security requirement of every route, `[{ bearer: [] }]` say. It only documents: the host declares
   * the scheme in its document's components, and its guard still checks the credentials.
   */
  security?: Array<Record<string, string[]>>
  /**
   * Default `true`: the 200 of GET /preview and GET /watch is documented under its media type. `false` declares it
   * as a `response` schema titled `PreviewImage` or `EventStream`, listed as `application/json`: for a server that
   * maps those titles itself (basalt-server's `checkContract`, which reads `response` only), or whose `guard` adds
   * `response` schemas, which would otherwise replace the two routes' answers in the document.
   */
  mediaTypes?: boolean
}

/** A body the handler reads itself (`parse: 'none'`), documented for OpenAPI only. */
function requestBody<C extends Record<string, { schema: object }>>(content: C) {
  return { required: true, content }
}

const jsonBody = (schema: object) => requestBody({ 'application/json': { schema } })

const IMAGE = { schema: { type: 'string', format: 'binary' } } as const

const NO_CONTENT = t.Void({ description: 'No content' })

const problemAnswer = (description: string) => ({
  description,
  content: { [PROBLEM_CONTENT_TYPE]: { schema: Problem as object } },
})

// `@elysia/openapi` replaces `detail.responses` with a route's `response` map and names no media type there, so a
// route whose 200 is no JSON carries one of the two. Both are typed as the map, so a typed client reads the same.
function answers<D extends object, S extends object>(
  mediaTypes: boolean,
  detail: D,
  response: S,
  documented: Record<string, object>,
): { detail: D; response: S } {
  if (!mediaTypes) return { detail, response }
  return { detail: { ...detail, responses: documented } } as { detail: D; response: S }
}

export function drawRoutes(options: DrawRoutesOptions) {
  const shared = {
    ...options.detail,
    tags: options.tags ?? ['draw'],
    ...(options.security && { security: options.security }),
  }

  const serve =
    (handler: Handler) =>
    async ({ request }: { request: Request }): Promise<Response> => {
      try {
        const workspace = await options.workspaceFor(request)
        const previews = await options.previewsFor?.(request)
        return await handler({
          workspace,
          previews,
          request,
          url: new URL(request.url),
          maxBodyBytes: options.maxBodyBytes,
          heartbeatMs: options.heartbeatMs,
        })
      } catch (error) {
        if (error instanceof Response) return error
        throw error
      }
    }

  const mediaTypes = options.mediaTypes ?? true

  return new Elysia({ prefix: options.prefix ?? '/api' })
    .get(
      '/drawings',
      {
        detail: { ...shared, summary: 'List the drawings and folders, or the trash' },
        query: ListQuery,
        response: { 200: Listing, 400: Problem },
      },
      serve(listDrawings),
    )
    .get(
      '/drawing',
      {
        detail: { ...shared, summary: 'Read a drawing and its rev' },
        query: IdQuery,
        response: { 200: ReadAnswer, 400: Problem, 404: Problem, 422: Problem },
      },
      serve(readDrawing),
    )
    .put(
      '/drawing',
      {
        parse: 'none',
        detail: {
          ...shared,
          summary: 'Save a drawing; base is the rev the edit started from, absent to create',
          requestBody: jsonBody(Drawing),
        },
        query: SaveQuery,
        response: {
          200: SaveAnswer,
          400: Problem,
          404: Problem,
          409: ConflictProblem,
          413: Problem,
          422: InvalidDrawingProblem,
        },
      },
      serve(saveDrawing),
    )
    .delete(
      '/drawing',
      {
        detail: { ...shared, summary: 'Move a drawing to the trash' },
        query: IdQuery,
        response: { 204: NO_CONTENT, 400: Problem, 404: Problem },
      },
      serve(trashDrawing),
    )
    .post(
      '/restore',
      {
        parse: 'none',
        detail: {
          ...shared,
          summary: 'Bring back the newest trashed copy',
          requestBody: jsonBody(RestoreBody),
        },
        response: { 200: RestoreAnswer, 400: Problem, 404: Problem, 409: Problem },
      },
      serve(restoreDrawing),
    )
    .post(
      '/move',
      {
        parse: 'none',
        detail: {
          ...shared,
          summary: 'Move or rename a drawing',
          requestBody: jsonBody(MoveBody),
        },
        response: { 204: NO_CONTENT, 400: Problem, 404: Problem, 409: Problem },
      },
      serve(moveDrawing),
    )
    .post(
      '/mkdir',
      {
        parse: 'none',
        detail: { ...shared, summary: 'Make an empty folder', requestBody: jsonBody(MkdirBody) },
        response: { 204: NO_CONTENT, 400: Problem },
      },
      serve(makeFolder),
    )
    .get(
      '/history',
      {
        detail: { ...shared, summary: 'The saved revisions, newest first' },
        query: HistoryQuery,
        response: { 200: HistoryAnswer, 400: Problem, 404: Problem },
      },
      serve(drawingHistory),
    )
    .get(
      '/revision',
      {
        detail: { ...shared, summary: 'Read one saved revision' },
        query: RevisionQuery,
        response: { 200: RevisionAnswer, 400: Problem, 404: Problem, 422: Problem },
      },
      serve(readRevision),
    )
    .put(
      '/preview',
      {
        parse: 'none',
        detail: {
          ...shared,
          summary: 'Store the image of a drawing for one scene hash',
          requestBody: requestBody({ 'image/png': IMAGE, 'image/svg+xml': IMAGE }),
        },
        query: PutPreviewQuery,
        response: { 204: NO_CONTENT, 400: Problem, 404: Problem, 413: Problem, 415: Problem },
      },
      serve(putPreview),
    )
    .get(
      '/preview',
      {
        query: PreviewQuery,
        ...answers(
          mediaTypes,
          { ...shared, summary: 'The image of a drawing for one scene hash' },
          { 200: PreviewImage, 400: Problem, 404: Problem },
          {
            200: {
              description: 'The image',
              content: { 'image/png': IMAGE, 'image/svg+xml': IMAGE },
            },
            400: problemAnswer('A query or id the route refuses'),
            404: problemAnswer('No preview for that scene'),
          },
        ),
      },
      serve(getPreview),
    )
    .get(
      '/watch',
      {
        query: IdQuery,
        ...answers(
          mediaTypes,
          {
            ...shared,
            summary: 'Server-sent events: ready, then change { id, rev } for each change',
          },
          { 200: EventStream, 400: Problem },
          {
            200: {
              description: 'A server-sent event stream',
              content: { 'text/event-stream': { schema: { type: 'string' } } },
            },
            400: problemAnswer('A query or id the route refuses'),
          },
        ),
      },
      serve(watchDrawing),
    )
}

export type DrawRoutes = ReturnType<typeof drawRoutes>
