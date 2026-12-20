import { queryOptions } from '@tanstack/react-query'
import { drawingsToMove } from '../lib/move-local'
import { localWorkspace } from '../lib/workspace'

/** How many drawings this browser holds that are worth moving. */
export const localCountQuery = queryOptions({
  queryKey: ['local-drawings'],
  queryFn: async () => (await drawingsToMove(localWorkspace)).length,
  staleTime: Number.POSITIVE_INFINITY,
  networkMode: 'always',
})
