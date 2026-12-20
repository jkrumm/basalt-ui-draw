/**
 * Publishing a drawing: `/api/share` and `/api/shares` take a session or a write token (the guard refuses a read
 * token there), and `/api/s/:share` is public. A link that is malformed, unknown or revoked is the same 404.
 */
import { Problem, problemResponse } from 'basalt-server/elysia'
import type { Log } from 'basalt-server/telemetry'
import { WorkspaceError } from 'basalt-ui-draw/core'
import type { Workspace } from 'basalt-ui-draw/core'
import { Elysia, problem, status, t } from 'elysia'
import { userOf } from '../auth/guard.ts'
import { MAX_SHARES } from './service.ts'
import type { Share, ShareService } from './service.ts'

export type ShareRoutesOptions = {
  readonly shares: ShareService
  readonly workspaceFor: (request: Request) => Workspace | Promise<Workspace>
  /** The public origin a link starts with */
  readonly origin: string
  readonly log: Pick<Log, 'warn'>
}

/** A published scene carries its drawing's name here, without folder and extension, percent-encoded. */
export const TITLE_HEADER = 'x-draw-title'

const tags = ['share']

const Published = t.Object({ id: t.String(), url: t.String(), updatedAt: t.String() })

const ShareList = t.Object({
  shares: t.Array(
    t.Object({
      id: t.String(),
      drawingId: t.String(),
      url: t.String(),
      createdAt: t.String(),
      updatedAt: t.String(),
    }),
  ),
})

const NO_CONTENT = t.Void({ description: 'No content' })
const SIGNED_IN = { 401: Problem, 403: Problem } as const
const Param = t.Object({ share: t.String() })

const NOT_FOUND = {
  type: 'share_not_found',
  title: 'Not Found',
  detail: 'This link is not available.',
} as const

const notFound = () => problem(404, NOT_FOUND)

/** What the Workspace refuses a publish with: no such drawing, or an id that is none. */
function refusalOf(error: WorkspaceError) {
  if (error.code === 'not-found') {
    return problem(404, { type: 'not_found', title: 'Not Found', detail: error.message })
  }
  if (error.code === 'invalid-id') {
    return problem(400, { type: 'invalid_id', title: 'Bad Request', detail: error.message })
  }
  throw error
}

function accountOf(request: Request): string {
  const user = userOf(request)
  // The guard answered every request without a user.
  if (!user) throw new Error('the share routes are not behind the session guard')
  return user.id
}

const titleOf = (drawingId: string) =>
  drawingId.slice(drawingId.lastIndexOf('/') + 1).replace(/\.excalidraw$/, '')

export function shareRoutes(options: ShareRoutesOptions) {
  const { shares, origin, log } = options
  const urlOf = (share: Share) => `${origin}/s/${share.id}`

  return new Elysia()
    .post(
      '/api/share',
      {
        detail: {
          tags,
          summary: 'Publish a drawing as it is now; a drawing with a link keeps it',
        },
        query: t.Object({ id: t.String() }),
        response: {
          200: Published,
          400: Problem,
          404: Problem,
          409: Problem,
          422: Problem,
          ...SIGNED_IN,
        },
      },
      async ({ request, query }) => {
        try {
          const workspace = await options.workspaceFor(request)
          const made = await shares.publish(accountOf(request), workspace, query.id)
          if (made !== null) {
            return { id: made.id, url: urlOf(made), updatedAt: made.updatedAt }
          }
        } catch (error) {
          if (error instanceof WorkspaceError) return refusalOf(error)
          throw error
        }
        return problem(409, {
          type: 'share_limit',
          title: 'Conflict',
          detail: `An account keeps at most ${MAX_SHARES} links: stop sharing one first.`,
        })
      },
    )
    .get(
      '/api/shares',
      {
        detail: { tags, summary: 'The links of the account that are not revoked' },
        response: { 200: ShareList, ...SIGNED_IN },
      },
      async ({ request }) => ({
        shares: (await shares.list(accountOf(request))).map((share) => ({
          ...share,
          url: urlOf(share),
        })),
      }),
    )
    .delete(
      '/api/shares/:id',
      {
        detail: { tags, summary: 'Stop sharing: the link answers 404 from now on' },
        params: t.Object({ id: t.String() }),
        response: { 204: NO_CONTENT, 404: Problem, ...SIGNED_IN },
      },
      async ({ request, params }) =>
        (await shares.revoke(accountOf(request), params.id)) ? status(204, undefined) : notFound(),
    )
    .get(
      '/api/s/:share',
      {
        detail: {
          tags,
          summary: `The scene behind a link, for anyone; ${TITLE_HEADER} names the drawing`,
        },
        params: Param,
        response: { 200: t.Record(t.String(), t.Unknown()), 404: Problem },
      },
      async ({ params, set }) => {
        const snapshot = await shares.read(params.share)
        if (snapshot === null) {
          // A returned Response leaves set.status at 200 for the access log and the span.
          set.status = 404
          return problemResponse({ status: 404, ...NOT_FOUND })
        }
        return new Response(snapshot.bytes, {
          headers: {
            'content-type': 'application/json',
            'cache-control': 'no-store',
            'x-robots-tag': 'noindex, nofollow',
            'referrer-policy': 'no-referrer',
            [TITLE_HEADER]: encodeURIComponent(titleOf(snapshot.drawingId)),
          },
        })
      },
    )
    .post(
      '/api/s/:share/report',
      {
        detail: { tags, summary: 'Report a link' },
        params: Param,
        body: t.Object({ reason: t.String({ minLength: 1, maxLength: 500 }) }),
        response: {
          202: t.Object({}, { description: 'Accepted' }),
          404: Problem,
          422: Problem,
        },
      },
      async ({ params, body }) => {
        const report = await shares.report(params.share, body.reason)
        if (report === null) return notFound()
        // The id and never the reason: what a visitor writes stays in the database.
        if (report.stored) log.warn('share reported', { 'share.id': params.share })
        return status(202, {})
      },
    )
}
