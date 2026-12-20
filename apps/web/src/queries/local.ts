import { queryOptions } from '@tanstack/react-query'
import { localWorkspace } from '../lib/workspace'

/** How many drawings this browser holds. */
export const localCountQuery = queryOptions({
  queryKey: ['local-drawings'],
  queryFn: async () => (await localWorkspace.list()).drawings.length,
  staleTime: Number.POSITIVE_INFINITY,
  networkMode: 'always',
})
