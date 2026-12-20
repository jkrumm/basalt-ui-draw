/**
 * The door of the origin behind the Worker: every path but the container's probe needs the header the Worker sets,
 * `x-draw-edge`, equal to `EDGE_SECRET`. The origin sits on a public name, so without it a direct request could
 * present any `x-client-ip` and dodge the per-client rate limits. Digests are compared, in constant time.
 */
import { matchToken, parseTokens, problemResponse } from 'basalt-server/elysia'
import { Elysia } from 'elysia'

export const EDGE_HEADER = 'x-draw-edge'
/** The container's probe, which never passes the Worker */
const OPEN_PATHS = new Set(['/health'])

export function edgeGuard(secret: string) {
  const tokens = parseTokens(`edge:${secret}`, 'EDGE_SECRET')
  return new Elysia().onRequest(({ request, set }) => {
    if (OPEN_PATHS.has(new URL(request.url).pathname)) return undefined
    const presented = request.headers.get(EDGE_HEADER)
    if (presented !== null && matchToken(tokens, presented) !== undefined) return undefined
    // A returned Response leaves set.status at 200 for the access log and the span.
    set.status = 403
    return problemResponse({
      status: 403,
      type: 'edge_required',
      title: 'Forbidden',
      detail: 'This server answers through draw.basalt-ui.com only.',
    })
  })
}
