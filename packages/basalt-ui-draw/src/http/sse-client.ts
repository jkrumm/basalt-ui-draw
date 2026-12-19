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

export interface OpenEventStreamOptions {
  fetch: FetchLike
  headers?: HeadersInit
  /** `include` sends cookies to another origin; the default is the fetch's own. */
  credentials?: RequestCredentials
  /** Aborting ends the stream and resolves the promise. */
  signal: AbortSignal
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

/** Resolves when the stream ends or `signal` aborts; rejects on a network error or a non-2xx answer. */
export async function openEventStream(url: string, options: OpenEventStreamOptions): Promise<void> {
  const { signal } = options
  if (signal.aborted) return
  const headers = new Headers(options.headers)
  headers.set('accept', 'text/event-stream')
  try {
    const response = await options.fetch(url, {
      method: 'GET',
      headers,
      signal,
      ...(options.credentials === undefined ? {} : { credentials: options.credentials }),
    })
    if (!response.ok) throw new Error(`GET ${url}: ${response.status} ${response.statusText}`)
    if (response.body === null) throw new Error(`GET ${url}: the answer has no body`)
    options.onOpen?.()
    const decoder = new TextDecoder()
    const feed = frameParser(options.onEvent)
    // oxlint-disable-next-line basalt/data-primitive -- this is the fetch reader itself, UI-free and without basalt-ui, so the Transport adapter of an app can wrap it; no basalt-ui gap
    const reader = response.body.getReader()
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        feed(decoder.decode(value, { stream: true }))
      }
    } finally {
      reader.cancel().catch(() => undefined)
    }
  } catch (error) {
    if (!signal.aborted) throw error
  }
}
