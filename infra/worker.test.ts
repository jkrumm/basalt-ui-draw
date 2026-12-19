import { describe, expect, test } from 'bun:test'
import worker, { proxyApi } from './worker'

type Call = { url: string; init: RequestInit }

const fakeFetch = (respond: () => Response) => {
  const calls: Call[] = []
  const fetcher = ((url: string, init: RequestInit) => {
    calls.push({ url, init })
    return Promise.resolve(respond())
  }) as unknown as typeof fetch
  return { calls, fetcher }
}

const request = (path: string, init: RequestInit = {}) =>
  new Request(`https://draw.example.com${path}`, init)

describe('the API proxy', () => {
  test('an empty origin answers 404 problem+json with x-draw-api: off', async () => {
    const res = await worker.fetch(request('/api/health'), { API_ORIGIN: '' })
    expect(res.status).toBe(404)
    expect(res.headers.get('x-draw-api')).toBe('off')
    expect(res.headers.get('content-type')).toBe('application/problem+json')
    expect((await res.json()) as { status: number }).toMatchObject({ status: 404 })
  })

  test('a missing origin is the same as an empty one', async () => {
    const res = await worker.fetch(request('/api/health'), {})
    expect(res.headers.get('x-draw-api')).toBe('off')
  })

  test('with an origin the request is forwarded with the method, path, query and manual redirects', async () => {
    const { calls, fetcher } = fakeFetch(() => new Response('ok'))
    const res = await proxyApi(
      request('/api/drawings?x=1', { method: 'POST', body: 'hello', headers: { 'x-a': 'b' } }),
      { API_ORIGIN: 'https://origin.example.net/', EDGE_SECRET: 's3' },
      fetcher,
    )
    expect(await res.text()).toBe('ok')
    const call = calls[0]!
    expect(call.url).toBe('https://origin.example.net/api/drawings?x=1')
    expect(call.init.method).toBe('POST')
    expect(call.init.redirect).toBe('manual')
    const headers = call.init.headers as Headers
    expect(headers.get('x-a')).toBe('b')
    expect(headers.get('x-draw-edge')).toBe('s3')
    expect(headers.has('host')).toBe(false)
  })

  test('an edge or client-address header the client sent is overwritten', async () => {
    const { calls, fetcher } = fakeFetch(() => new Response(null, { status: 204 }))
    await proxyApi(
      request('/api/me', {
        headers: {
          'x-draw-edge': 'forged',
          'x-client-ip': '6.6.6.6',
          'cf-connecting-ip': '203.0.113.9',
        },
      }),
      { API_ORIGIN: 'https://origin.example.net', EDGE_SECRET: 'real' },
      fetcher,
    )
    const headers = calls[0]?.init.headers as Headers
    expect(headers.get('x-draw-edge')).toBe('real')
    expect(headers.get('x-client-ip')).toBe('203.0.113.9')
  })

  test('a forged client-address header is dropped when Cloudflare gave none', async () => {
    const { calls, fetcher } = fakeFetch(() => new Response(null, { status: 204 }))
    await proxyApi(
      request('/api/me', { headers: { 'x-client-ip': '6.6.6.6' } }),
      { API_ORIGIN: 'https://origin.example.net', EDGE_SECRET: 'real' },
      fetcher,
    )
    expect((calls[0]!.init.headers as Headers).has('x-client-ip')).toBe(false)
  })

  test('a 302 with set-cookie is returned as it is', async () => {
    const upstream = new Response(null, {
      status: 302,
      headers: { location: 'https://github.com/login/oauth/authorize?x=1' },
    })
    upstream.headers.append('set-cookie', 'a=1; Path=/; HttpOnly')
    upstream.headers.append('set-cookie', 'b=2; Path=/; Secure')
    const { fetcher } = fakeFetch(() => upstream)
    const res = await proxyApi(
      request('/api/auth/sign-in/github'),
      { API_ORIGIN: 'https://origin.example.net', EDGE_SECRET: 's' },
      fetcher,
    )
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('https://github.com/login/oauth/authorize?x=1')
    expect(res.headers.getSetCookie()).toEqual(['a=1; Path=/; HttpOnly', 'b=2; Path=/; Secure'])
  })

  test('a streamed body reaches the caller chunk by chunk', async () => {
    const encoder = new TextEncoder()
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => (release = resolve))
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(encoder.encode('one'))
        await gate
        controller.enqueue(encoder.encode('two'))
        controller.close()
      },
    })
    const { fetcher } = fakeFetch(
      () => new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
    )
    const res = await proxyApi(
      request('/api/events'),
      { API_ORIGIN: 'https://origin.example.net', EDGE_SECRET: 's' },
      fetcher,
    )
    const reader = res.body!.getReader()
    const first = await reader.read()
    // The first chunk is here while the origin has not finished: nothing buffered the stream.
    expect(new TextDecoder().decode(first.value)).toBe('one')
    release!()
    const second = await reader.read()
    expect(new TextDecoder().decode(second.value)).toBe('two')
    expect((await reader.read()).done).toBe(true)
  })

  test("a path outside /api/ is not the Worker's", async () => {
    const res = await worker.fetch(request('/d/anything'), {})
    expect(res.status).toBe(404)
  })
})
