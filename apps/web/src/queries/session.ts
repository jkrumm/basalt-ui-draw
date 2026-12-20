/** Who is signed in; `null` for a visitor and on an instance without accounts. */
import { queryOptions } from '@tanstack/react-query'
import { authClient } from '../lib/auth-client'
import { hostedQuery } from './hosted'

export type SessionUser = {
  id: string
  /** The GitHub login */
  login: string
  name: string
  image: string | undefined
  /** Changes at every sign-in */
  sessionId: string
}

export const sessionQuery = queryOptions({
  queryKey: ['session'],
  queryFn: async ({ client }): Promise<SessionUser | null> => {
    const config = await client.query(hostedQuery)
    if (!config.hosted) return null
    const { data, error } = await authClient.getSession()
    // Never "signed out" for a failure: the browser's drawings would pass for the account's.
    if (error) throw new Error(error.message ?? 'The sign-in could not be checked.')
    if (data === null) return null
    const { id, name, image, githubLogin } = data.user
    return {
      id,
      name,
      login: githubLogin,
      image: image ?? undefined,
      sessionId: data.session.id,
    }
  },
  staleTime: 5 * 60_000,
  retry: false,
  networkMode: 'always',
})
