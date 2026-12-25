import { useSuspenseQuery } from '@tanstack/react-query'
import { createIdbPreviewStore, createIdbWorkspace } from 'basalt-ui-draw/browser'
import type { Workspace } from 'basalt-ui-draw/core'
import { createHttpWorkspace } from 'basalt-ui-draw/http'
import { hostedQuery } from '../queries/hosted'
import { sessionQuery } from '../queries/session'
import type { SessionUser } from '../queries/session'

/** The drawings of this browser: one IndexedDB database, no server. */
export const localWorkspace = createIdbWorkspace({ name: 'basalt-ui-draw' })

/** The thumbnails of those drawings, in this browser too: the server keeps none. */
export const localPreviews = createIdbPreviewStore({ name: 'basalt-ui-draw-previews' })

/** The drawings behind this origin's routes: a signed-in account's (its session cookie) or a server's folder. */
const serverWorkspace = createHttpWorkspace({ baseUrl: '', cookies: true })

/** Where the drawings are: this origin for a signed-in account or a folder server, else this browser. */
export function useWorkspace(): { workspace: Workspace; user: SessionUser | null } {
  const { data: user } = useSuspenseQuery(sessionQuery)
  const { data: config } = useSuspenseQuery(hostedQuery)
  const folder = !config.hosted && config.folder === true
  return { user, workspace: user !== null || folder ? serverWorkspace : localWorkspace }
}
