import { useSuspenseQuery } from '@tanstack/react-query'
import { createIdbWorkspace } from 'basalt-ui-draw/browser'
import type { Workspace } from 'basalt-ui-draw/core'
import { createHttpWorkspace } from 'basalt-ui-draw/http'
import { sessionQuery } from '../queries/session'
import type { SessionUser } from '../queries/session'

/** The drawings of this browser: one IndexedDB database, no server. */
export const localWorkspace = createIdbWorkspace({ name: 'basalt-ui-draw' })

/** The drawings of the signed-in account, over this origin's routes and its session cookie. */
const accountWorkspace = createHttpWorkspace({ baseUrl: '', cookies: true })

/** Where the drawings are: the account when someone is signed in, else this browser. */
export function useWorkspace(): { workspace: Workspace; user: SessionUser | null } {
  const { data: user } = useSuspenseQuery(sessionQuery)
  return { user, workspace: user === null ? localWorkspace : accountWorkspace }
}
