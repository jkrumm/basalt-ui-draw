// A server-sent event stream without a framework: the headers a proxy needs to pass it through unbuffered, a
// comment line every `heartbeatMs` so an idle connection is not closed (Bun closes one after 10 s), and one
// cleanup on the request's abort or the reader's cancel.

export interface SseFrame {
  /** The event name; absent is a plain `message`. */
  event?: string
  /** A string goes out as it is, anything else as JSON. */
  data?: unknown
}

export interface EventStreamOptions {
  /** The request's signal: the stream ends when it aborts. */
  signal: AbortSignal
  /** A comment line this often; 0 turns it off. */
  heartbeatMs: number
  /** Called once with `send`; returns the cleanup, run once when the stream ends. */
  start: (send: (frame: SseFrame) => void) => () => void
}

export const SSE_HEARTBEAT_MS = 5000

export const SSE_HEADERS = {
  'content-type': 'text/event-stream',
  'cache-control': 'no-cache, no-transform',
  'x-accel-buffering': 'no',
} as const

/** One frame as text. Throws on a line break in `event`: it would end the frame early. */
export function encodeFrame(frame: SseFrame): string {
  let text = ''
  if (frame.event !== undefined) {
    if (/[\r\n]/.test(frame.event)) throw new TypeError('an SSE event name holds no line break')
    text += `event: ${frame.event}\n`
  }
  if (frame.data !== undefined) {
    const data = typeof frame.data === 'string' ? frame.data : JSON.stringify(frame.data)
    for (const part of data.split(/\r\n|\r|\n/)) text += `data: ${part}\n`
  }
  return `${text}\n`
}

export function eventStream(options: EventStreamOptions): Response {
  const encoder = new TextEncoder()
  let closed = false
  let cleanup: (() => void) | undefined
  let timer: ReturnType<typeof setInterval> | undefined
  let output: ReadableStreamDefaultController<Uint8Array> | undefined

  const finish = (): void => {
    if (closed) return
    closed = true
    options.signal.removeEventListener('abort', finish)
    clearInterval(timer)
    cleanup?.()
    try {
      output?.close()
    } catch {
      // Already closed by the reader's cancel.
    }
  }

  const write = (text: string): void => {
    if (!closed) output?.enqueue(encoder.encode(text))
  }

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      output = controller
      if (options.signal.aborted) return finish()
      options.signal.addEventListener('abort', finish, { once: true })
      cleanup = options.start((frame) => write(encodeFrame(frame)))
      if (options.heartbeatMs > 0) {
        timer = setInterval(() => write(': heartbeat\n\n'), options.heartbeatMs)
      }
    },
    cancel() {
      finish()
    },
  })
  return new Response(body, { headers: SSE_HEADERS })
}
