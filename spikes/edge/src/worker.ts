// The Worker: static assets for the page, and a same-origin proxy for /api/*.
interface Env {
  ORIGIN: string
  ASSETS: { fetch: (request: Request) => Promise<Response> }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)

    if (url.pathname === '/__ip') {
      return new Response(request.headers.get('cf-connecting-ip') ?? '')
    }

    if (url.pathname.startsWith('/api/')) {
      const headers = new Headers(request.headers)
      headers.delete('host')
      const ip = request.headers.get('cf-connecting-ip')
      // Never pass on an x-client-ip the client sent itself.
      headers.delete('x-client-ip')
      if (ip !== null) headers.set('x-client-ip', ip)
      const hasBody = request.method !== 'GET' && request.method !== 'HEAD'
      const upstream = await fetch(new URL(url.pathname + url.search, env.ORIGIN), {
        method: request.method,
        headers,
        body: hasBody ? request.body : null,
        redirect: 'manual',
      })
      // The body is passed on as a stream, never read here.
      return new Response(upstream.body, upstream)
    }

    return env.ASSETS.fetch(request)
  },
}
