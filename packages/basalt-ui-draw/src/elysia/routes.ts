// The Elysia plugin: every route of handlers.ts under one prefix, with its schemas, so `@elysia/openapi` lists it
// under the `draw` tag and an Eden client reads its types. It checks no credentials: the app's guard runs first.

import { Elysia, t } from 'elysia'
import type { PreviewStore, Workspace } from '../core/index.js'
import {
  drawingHistory,
  getPreview,
  listDrawings,
  makeFolder,
  moveDrawing,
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
  HistoryAnswer,
  HistoryQuery,
  IdQuery,
  InvalidDrawingProblem,
  ListQuery,
  Listing,
  MkdirBody,
  MoveBody,
  Drawing,
  PreviewQuery,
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
}

const TAGS = ['draw']

/** A body the handler reads itself (`parse: 'none'`), documented for OpenAPI only. */
function requestBody<C extends Record<string, { schema: object }>>(content: C) {
  return { required: true, content }
}

const jsonBody = (schema: object) => requestBody({ 'application/json': { schema } })

const IMAGE = { schema: { type: 'string', format: 'binary' } } as const

const NO_CONTENT = t.Void({ description: 'No content' })

export function drawRoutes(options: DrawRoutesOptions) {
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

  return new Elysia({ prefix: options.prefix ?? '/api' })
    .get(
      '/drawings',
      {
        detail: { tags: TAGS, summary: 'List the drawings and folders, or the trash' },
        query: ListQuery,
        response: { 200: Listing, 400: Problem },
      },
      serve(listDrawings),
    )
    .get(
      '/drawing',
      {
        detail: { tags: TAGS, summary: 'Read a drawing and its rev' },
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
          tags: TAGS,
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
        detail: { tags: TAGS, summary: 'Move a drawing to the trash' },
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
          tags: TAGS,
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
          tags: TAGS,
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
        detail: { tags: TAGS, summary: 'Make an empty folder', requestBody: jsonBody(MkdirBody) },
        response: { 204: NO_CONTENT, 400: Problem },
      },
      serve(makeFolder),
    )
    .get(
      '/history',
      {
        detail: { tags: TAGS, summary: 'The saved revisions, newest first' },
        query: HistoryQuery,
        response: { 200: HistoryAnswer, 400: Problem, 404: Problem },
      },
      serve(drawingHistory),
    )
    .get(
      '/revision',
      {
        detail: { tags: TAGS, summary: 'Read one saved revision' },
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
          tags: TAGS,
          summary: 'Store the image of a drawing for one scene hash',
          requestBody: requestBody({ 'image/png': IMAGE, 'image/svg+xml': IMAGE }),
        },
        query: PreviewQuery,
        response: { 204: NO_CONTENT, 400: Problem, 404: Problem, 413: Problem, 415: Problem },
      },
      serve(putPreview),
    )
    .get(
      '/preview',
      {
        detail: {
          tags: TAGS,
          summary: 'The image of a drawing for one scene hash',
          responses: {
            200: {
              description: 'The image',
              content: { 'image/png': IMAGE, 'image/svg+xml': IMAGE },
            },
          },
        },
        query: PreviewQuery,
        response: { 400: Problem, 404: Problem },
      },
      serve(getPreview),
    )
    .get(
      '/watch',
      {
        detail: {
          tags: TAGS,
          summary: 'Server-sent events: ready, then change { id, rev } for each change',
          responses: {
            200: {
              description: 'An event stream',
              content: { 'text/event-stream': { schema: { type: 'string' } } },
            },
          },
        },
        query: IdQuery,
        response: { 400: Problem },
      },
      serve(watchDrawing),
    )
}

export type DrawRoutes = ReturnType<typeof drawRoutes>
