/** `GET /api/openapi.json`: the document of the routes, made by the package's contract check. */
import { openApiDocument, PROBLEM_TYPE } from 'basalt-server/elysia'
import { Elysia, t } from 'elysia'
import type { AnyElysia } from 'elysia'

/** What the document says about this app; the check and the route read the same. */
export const OPENAPI_INFO = {
  title: 'basalt-ui-draw',
  version: '0.0.0',
  auth: 'none',
  /** Schemas by title that are not JSON: the routes' richer problem documents, the watch and the preview. */
  contentTypes: {
    ConflictProblem: PROBLEM_TYPE,
    InvalidDrawingProblem: PROBLEM_TYPE,
    EventStream: 'text/event-stream',
    PreviewImage: 'image/png',
  },
  /** The error answers that are no problem document: health while draining. */
  nonProblem: ['GET /health 503', 'GET /api/health 503'],
} as const

/** `app` is read at the request, so the document lists every route mounted on it. */
export function openApiRoutes(app: () => AnyElysia) {
  return new Elysia().get(
    '/api/openapi.json',
    { response: { 200: t.Record(t.String(), t.Unknown()) }, detail: { hide: true } },
    async (): Promise<Record<string, unknown>> => ({
      ...(await openApiDocument(app(), OPENAPI_INFO)),
    }),
  )
}
