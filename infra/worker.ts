// The Worker of draw.basalt-ui.com. The static app is served by the assets binding; this code runs first only for
// /api/* (run_worker_first), as a same-origin proxy so a later session cookie is same-site (docs/hosting.md).
// Until API_ORIGIN is set the API answers 404 with the header `x-draw-api: off`.
export interface Env {
  /** The API's origin, no trailing slash. Empty means the API is off. */
  API_ORIGIN?: string
  /** Sent to the origin as `x-draw-edge`; the server refuses an /api call without it. */
  EDGE_SECRET?: string
}

export const apiOff = (): Response =>
  new Response(
    JSON.stringify({
      type: 'about:blank',
      title: 'The API is not switched on',
      status: 404,
      detail: 'This instance serves the browser-only app; no server sits behind /api yet.',
    }),
    { status: 404, headers: { 'content-type': 'application/problem+json', 'x-draw-api': 'off' } },
  )

export const proxyApi = async (
  request: Request,
  env: Env,
  fetcher: typeof fetch = fetch,
): Promise<Response> => {
  const origin = (env.API_ORIGIN ?? '').trim().replace(/\/+$/, '')
  if (origin === '') return apiOff()

  const url = new URL(request.url)
  const headers = new Headers(request.headers)
  headers.delete('host')
  // A header the client sent is never passed on: the edge sets both itself.
  headers.delete('x-draw-edge')
  headers.delete('x-client-ip')
  headers.set('x-draw-edge', env.EDGE_SECRET ?? '')
  const ip = request.headers.get('cf-connecting-ip')
  if (ip !== null) headers.set('x-client-ip', ip)

  const hasBody = request.method !== 'GET' && request.method !== 'HEAD'
  const upstream = await fetcher(origin + url.pathname + url.search, {
    method: request.method,
    headers,
    body: hasBody ? request.body : null,
    // The GitHub sign-in answers with redirects the browser must follow itself.
    redirect: 'manual',
    // A request body is a stream.
    ...(hasBody ? { duplex: 'half' } : {}),
  } as RequestInit)
  // The body is passed on as a stream, never read here: set-cookie, redirects and server-sent events go through.
  return new Response(upstream.body, upstream)
}

// oxlint-disable-next-line import/no-default-export -- a Worker's entry is its default export
export default {
  fetch: (request: Request, env: Env): Promise<Response> | Response => {
    if (new URL(request.url).pathname.startsWith('/api/')) return proxyApi(request, env)
    // Run first only for /api/*; anything else here is a routing mistake.
    return new Response('Not found', { status: 404 })
  },
}
