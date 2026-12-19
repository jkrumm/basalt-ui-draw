import { createIdbWorkspace } from 'basalt-ui-draw/browser'

/** The drawings of this browser: one IndexedDB database, no server. */
export const workspace = createIdbWorkspace({ name: 'basalt-ui-draw' })
