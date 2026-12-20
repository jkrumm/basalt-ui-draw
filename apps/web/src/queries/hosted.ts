/** Whether this origin has accounts or serves a folder, asked once per page. */
import { queryOptions } from '@tanstack/react-query'

export type HostedConfig =
  | { hosted: false; folder?: boolean }
  | { hosted: true; signup: 'allowlist' | 'open'; imprintUrl?: string; privacyUrl?: string }

const TIMEOUT_MS = 1500

/** Any answer but a server's own, a slow one included, is the browser-only app. */
async function readConfig(): Promise<HostedConfig> {
  try {
    const response = await fetch('/api/config', { signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!response.ok) return { hosted: false }
    const body = (await response.json()) as HostedConfig
    if (body.hosted === true) return body
    return { hosted: false, ...(body.folder === true && { folder: true }) }
  } catch {
    return { hosted: false }
  }
}

export const hostedQuery = queryOptions({
  queryKey: ['hosted'],
  queryFn: readConfig,
  staleTime: Number.POSITIVE_INFINITY,
  gcTime: Number.POSITIVE_INFINITY,
  retry: false,
  // Offline it must answer `hosted: false`, not wait for the network.
  networkMode: 'always',
})
