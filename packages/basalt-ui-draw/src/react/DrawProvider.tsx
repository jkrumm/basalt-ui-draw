// The one seam every React part of this package reads: the workspace the drawings live in, the link a
// drawing has, and the optional stores a host may add. A seam left out means nothing, never a default that
// talks to a server. Shaped like basalt-ui-obsidian's VaultProvider: props in, `useDraw()` out, a throw outside.
// The context and its hooks are in `draw-context.ts`, re-exported here.

import { inAppHref } from 'basalt-ui'
import type { LinkHref, StorageLike } from 'basalt-ui'
import { ToastHost } from 'basalt-ui/page'
import { treePrefs } from 'basalt-ui/ui/tree'
import { useMemo, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import type { DrawingId, Workspace } from '../core/index.js'
import { DrawContext } from './draw-context.js'
import type {
  DetailsStore,
  DrawContextValue,
  DrawSession,
  PreviewStore,
  Watched,
} from './draw-context.js'
import { recentStore } from './home/recent.js'
import { documentsOf } from './save/documents.js'
import { tabsStore } from './tabs/tab-state.js'
import type { FoldersMode } from './tree-model.js'

/** The key of the drawing tree's remembered state: `basalt:tree:draw`. */
export const TREE_PREFS_KEY = 'draw'

function watched<T>(initial: T): Watched<T> {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    set(next) {
      value = next
      for (const listener of listeners) listener()
    },
    subscribe(cb) {
      listeners.add(cb)
      return () => void listeners.delete(cb)
    },
  }
}

function createSession(): Omit<DrawSession, 'documents'> {
  const listeners = new Set<() => void>()
  return {
    folders: watched<ReadonlySet<string>>(new Set()),
    filter: watched(''),
    details: new Map(),
    listStale: {
      emit() {
        for (const listener of listeners) listener()
      },
      subscribe(cb) {
        listeners.add(cb)
        return () => void listeners.delete(cb)
      },
    },
  }
}

export interface DrawProviderProps {
  workspace: Workspace
  /** The page of a drawing; the default is `/d/<encoded id>`. */
  hrefFor?: ((id: DrawingId) => LinkHref) | undefined
  previews?: PreviewStore | undefined
  /**
   * What a host knows of each drawing, read once per id and rev: the home page's cards and table show the
   * element count and the summary. Without it they show neither.
   */
  details?: DetailsStore | undefined
  /**
   * Where the tree's favourites, hidden nodes and open folders, the recents and the tabs live; the device's
   * `localStorage` without it.
   */
  storage?: StorageLike | undefined
  /**
   * Mounts basalt-ui's `ToastHost`, which shows "Moved to trash" and its Undo. Leave it off where the app
   * renders its own: basalt-ui connects one host per page, and a second one replaces the first.
   */
  toasts?: boolean | undefined
  /**
   * Which folders the tree shows; the home reads it too. `with-drawings` leaves out a folder with no drawing
   * below it, starts the tree at the folder every drawing shares and makes a new drawing there: for a
   * workspace that holds more than drawings, such as a notes vault. Default `all`.
   */
  folders?: FoldersMode | undefined
  children: ReactNode
}

export { useDraw } from './draw-context.js'
export type {
  DetailsStore,
  DrawContextValue,
  DrawingDetails,
  DrawSession,
  HeldDrawing,
  OpenDrawing,
  PreviewStore,
} from './draw-context.js'

export const defaultHrefFor = (id: DrawingId): LinkHref => inAppHref(`/d/${encodeURIComponent(id)}`)

export function DrawProvider(props: DrawProviderProps): ReactElement {
  const {
    workspace,
    hrefFor = defaultHrefFor,
    previews,
    details,
    storage,
    toasts = false,
    folders = 'all',
    children,
  } = props
  const [own] = useState(createSession)
  const session = useMemo(() => ({ ...own, documents: documentsOf(workspace) }), [own, workspace])
  const value: DrawContextValue = {
    workspace,
    folders,
    hrefFor,
    prefs: treePrefs(TREE_PREFS_KEY, storage === undefined ? {} : { storage }),
    recents: recentStore(storage),
    tabs: tabsStore(storage),
    session,
    ...(previews !== undefined && { previews }),
    ...(details !== undefined && { details }),
    ...(storage !== undefined && { storage }),
  }
  return (
    <DrawContext.Provider value={value}>
      {children}
      {toasts && <ToastHost />}
    </DrawContext.Provider>
  )
}
