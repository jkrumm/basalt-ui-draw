// A server-sent event reader over fetch. EventSource cannot send an Authorization header, so a bearer token
// needs fetch: this reads the response body, splits it into frames and calls `onEvent` for each. It reads one
// connection; reconnecting is the caller's (http-workspace.ts).

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export interface SseEvent {
  /** The `event:` name; `message` when the frame names none. */
  event: string
  /** The `data:` lines joined by a line feed. */
  data: string
}

export const SSE_IDLE_MS = 30_000

export interface OpenEventStreamOptions {
  fetch: FetchLike
  headers?: HeadersInit
  /** `include` sends cookies to another origin; the default is the fetch's own. */
  credentials?: RequestCredentials
  /** Aborting ends the stream and resolves the promise. */
  signal: AbortSignal
  /**
   * The connection ends after this long without an answer or a chunk, heartbeats included; default 30 s, 0 turns
   * it off. Set 0 for a server that sends no heartbeat (`heartbeatMs: 0`).
   */
  idleMs?: number
  onEvent: (event: SseEvent) => void
  /** Called once the server has answered 2xx, before the first frame. */
  onOpen?: () => void
}

/** Reads `field: value` lines into frames; a line starting `:` is a comment and is dropped. */
function frameParser(emit: (event: SseEvent) => void): (text: string) => void {
  let line = ''
  let name = ''
  let data: string[] = []
  let afterCr = false

  const endLine = (): void => {
    const text = line
    line = ''
    if (text === '') {
      if (data.length > 0) emit({ event: name === '' ? 'message' : name, data: data.join('\n') })
      name = ''
      data = []
      return
    }
    if (text.startsWith(':')) return
    const colon = text.indexOf(':')
    const field = colon === -1 ? text : text.slice(0, colon)
    const raw = colon === -1 ? '' : text.slice(colon + 1)
    const value = raw.startsWith(' ') ? raw.slice(1) : raw
    if (field === 'event') name = value
    else if (field === 'data') data.push(value)
  }

  return (text) => {
    for (const char of text) {
      if (char === '\r') {
        endLine()
        afterCr = true
        continue
      }
      const skip = afterCr && char === '\n'
      afterCr = false
      if (skip) continue
      if (char === '\n') endLine()
      else line += char
    }
  }
}

/** The answer, or a rejection once `signal` aborts: a host's fetch may not pass the signal on. */
function answered(send: () => Promise<Response>, signal: AbortSignal): Promise<Response> {
  return new Promise((resolve, reject) => {
    const request = send()
    const leave = (): void => {
      reject(new Error('no answer from the event stream'))
      // A body that still arrives has no reader.
      request.then((late) => late.body?.cancel()).catch(() => undefined)
    }
    signal.addEventListener('abort', leave, { once: true })
    request.finally(() => signal.removeEventListener('abort', leave)).then(resolve, reject)
  })
}

/**
 * Resolves when the stream ends, falls silent or `signal` aborts; rejects on a network error, a non-2xx answer or
 * no answer within the idle limit.
 */
export async function openEventStream(url: string, options: OpenEventStreamOptions): Promise<void> {
  const { signal, idleMs = SSE_IDLE_MS } = options
  if (signal.aborted) return
  const headers = new Headers(options.headers)
  headers.set('accept', 'text/event-stream')
  // This connection alone: the caller's abort ends it, and so does silence.
  const connection = new AbortController()
  const end = (): void => connection.abort()
  let timer: ReturnType<typeof setTimeout> | undefined
  let reading = false
  const heard = (): void => {
    clearTimeout(timer)
    if (idleMs > 0 && !connection.signal.aborted) timer = setTimeout(end, idleMs)
  }
  signal.addEventListener('abort', end, { once: true })
  connection.signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
  try {
    heard()
    const response = await answered(
      () =>
        options.fetch(url, {
          method: 'GET',
          headers,
          signal: connection.signal,
          ...(options.credentials === undefined ? {} : { credentials: options.credentials }),
        }),
      connection.signal,
    )
    if (connection.signal.aborted) {
      response.body?.cancel().catch(() => undefined)
      return
    }
    heard()
    if (!response.ok) throw new Error(`GET ${url}: ${response.status} ${response.statusText}`)
    if (response.body === null) throw new Error(`GET ${url}: the answer has no body`)
    const decoder = new TextDecoder()
    const feed = frameParser(options.onEvent)
    // oxlint-disable-next-line basalt/data-primitive -- this is the fetch reader itself, UI-free and without basalt-ui, so the Transport adapter of an app can wrap it; no basalt-ui gap
    const reader = response.body.getReader()
    reading = true
    // A host's fetch may not pass the signal on, so an abort ends the read here too.
    const cancel = (): void => void reader.cancel().catch(() => undefined)
    connection.signal.addEventListener('abort', cancel, { once: true })
    try {
      options.onOpen?.()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        heard()
        feed(decoder.decode(value, { stream: true }))
      }
    } finally {
      cancel()
    }
  } catch (error) {
    // A fetch that honours the signal errors the read of a stream that fell silent: that is its end, no failure.
    if (!signal.aborted && !(reading && connection.signal.aborted)) throw error
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', end)
  }
}
