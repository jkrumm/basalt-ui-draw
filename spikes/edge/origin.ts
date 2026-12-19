// The spike's stand-in for the API container: the same cookie, header and stream behaviour as the real one.
// Run: bun origin.ts [port]. Expose it with a quick tunnel (cloudflared tunnel --url http://localhost:<port>).
const port = Number(process.argv[2] ?? 8799)

const cookieOf = (request: Request, name: string): string | undefined => {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [key, ...value] = part.trim().split('=')
    if (key === name) return value.join('=')
  }
  return undefined
}

const json = (value: unknown, status = 200): Response =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })

Bun.serve({
  port,
  idleTimeout: 30,
  fetch(request) {
    const { pathname } = new URL(request.url)

    if (pathname === '/api/login' && request.method === 'POST') {
      const sid = crypto.randomUUID()
      return new Response(null, {
        status: 204,
        headers: { 'set-cookie': `sid=${sid}; HttpOnly; Secure; SameSite=Lax; Path=/` },
      })
    }

    if (pathname === '/api/me') {
      const sid = cookieOf(request, 'sid')
      return sid === undefined ? json({ error: 'no session' }, 401) : json({ sid })
    }

    if (pathname === '/api/ip') {
      return json({
        'cf-connecting-ip': request.headers.get('cf-connecting-ip'),
        'x-forwarded-for': request.headers.get('x-forwarded-for'),
        'x-client-ip': request.headers.get('x-client-ip'),
      })
    }

    if (pathname === '/api/events') {
      const encoder = new TextEncoder()
      let timer: ReturnType<typeof setInterval> | undefined
      let sent = 0
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          const send = () => {
            controller.enqueue(encoder.encode(`data: ${Date.now()}\n\n`))
            sent += 1
            if (sent === 10) {
              clearInterval(timer)
              controller.close()
            }
          }
          send()
          timer = setInterval(send, 1000)
        },
        cancel() {
          clearInterval(timer)
        },
      })
      // The headers of basalt-server's SSE answer (packages/server/src/elysia/sse.ts).
      return new Response(body, {
        headers: {
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache, no-transform',
          'x-accel-buffering': 'no',
        },
      })
    }

    return json({ error: 'not found' }, 404)
  },
})

console.log(`origin listening on :${port}`)
