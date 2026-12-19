/**
 * The door of local mode, which has no sign-in. A request must name this server by a loopback name (so a web page
 * that resolves its own name to 127.0.0.1 is refused), and a write sent by a browser must come from this origin.
 */
import { problemResponse } from 'basalt-server/elysia'
import { Elysia } from 'elysia'

export type GuardOptions = {
  /** Names the `Host` header may carry besides the loopback ones, lower case; any port */
  readonly allowedHosts: readonly string[]
  /** The port a loopback `Host` must name; `null` takes any, as behind a container's published port */
  readonly port: () => number | null
}

const LOOPBACK_NAMES = ['localhost', '127.0.0.1', '[::1]']
/** A name or a bracketed IPv6 address, then maybe a port: no user info, path or space. */
const HOST_HEADER = /^(\[[0-9a-f:.]+\]|[^[\]:/\\@?#\s]+)(?::(\d{1,5}))?$/
const WRITES = ['POST', 'PUT', 'PATCH', 'DELETE']

function hostAllowed(header: string, options: GuardOptions): boolean {
  const match = HOST_HEADER.exec(header)
  const name = match?.[1]
  if (name === undefined) return false
  if (options.allowedHosts.includes(name)) return true
  if (!LOOPBACK_NAMES.includes(name)) return false
  const port = options.port()
  return port === null || port === Number(match?.[2] ?? '80')
}

/** Whether `origin` names the same host and port as the `Host` header; `null` and garbage do not. */
function sameHost(origin: string, host: string): boolean {
  if (!URL.canParse(origin)) return false
  const from = new URL(origin)
  const to = `${from.protocol}//${host}`
  return URL.canParse(to) && new URL(to).host === from.host
}

const refuse = (type: string, detail: string) =>
  problemResponse({ status: 403, type, title: 'Forbidden', detail })

export function localGuard(options: GuardOptions) {
  return new Elysia().onRequest(({ request, set }) => {
    const host = (request.headers.get('host') ?? '').toLowerCase()
    const origin = request.headers.get('origin')
    let refusal: Response | undefined
    if (!hostAllowed(host, options)) {
      refusal = refuse('forbidden_host', 'The Host header does not name this server.')
    } else if (WRITES.includes(request.method) && origin !== null && !sameHost(origin, host)) {
      refusal = refuse('forbidden_origin', 'A write from another origin is refused.')
    }
    // A returned Response leaves set.status at 200 for the access log and the span.
    if (refusal) set.status = 403
    return refusal
  })
}
