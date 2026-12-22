// Where the routes are and what every request carries, one reading of `HttpWorkspaceOptions` for each client of them.

import type { HttpWorkspaceOptions } from './http-workspace.js'
import type { FetchLike } from './sse-client.js'

export function connectionOf(options: HttpWorkspaceOptions) {
  const send: FetchLike =
    options.fetch ?? ((input, init) => (globalThis.fetch as FetchLike)(input, init))
  return {
    base: `${options.baseUrl.replace(/\/+$/, '')}${options.prefix ?? '/api'}`,
    send,
    credentials: options.cookies === true ? ('include' as const) : undefined,
    headersOf: async (): Promise<Record<string, string>> => {
      const { headers } = options
      return (typeof headers === 'function' ? await headers() : headers) ?? {}
    },
  }
}
