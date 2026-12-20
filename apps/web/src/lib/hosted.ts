import { useQuery } from '@tanstack/react-query'
import { hostedQuery } from '../queries/hosted'
import type { HostedConfig } from '../queries/hosted'

/** How this instance signs in; `{ hosted: false }` until it said so, and for good when it did not. */
export function useHosted(): HostedConfig {
  return useQuery(hostedQuery).data ?? { hosted: false }
}
