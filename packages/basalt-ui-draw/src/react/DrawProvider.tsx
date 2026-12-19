// The one seam every React part of this package reads: the workspace the drawings live in, the link a
// drawing has, and the optional stores a host may add. A seam left out means nothing, never a default that
// talks to a server. Shaped like basalt-ui-obsidian's VaultProvider: props in, `useDraw()` out, a throw outside.

import { inAppHref } from 'basalt-ui'
import type { LinkHref, StorageLike } from 'basalt-ui'
import { ToastHost } from 'basalt-ui/page'
import { treePrefs } from 'basalt-ui/ui/tree'
import type { TreePrefs } from 'basalt-ui/ui/tree'
import { createContext, useContext, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import type { DrawingId, Rev, Workspace } from '../core/index.js'
import { recentStore } from './home/recent.js'
import type { SaveState } from './save/use-autosave.js'
import { tabsStore } from './tabs/tab-state.js'

/** Where a host keeps the thumbnails of drawings, by the rev they were drawn from. */
export interface PreviewStore {
  get(id: DrawingId, rev: Rev): Promise<string | undefined>
  put(id: DrawingId, rev: Rev, blob: Blob): Promise<void>
}

/** The key of the drawing tree's remembered state: `basalt:tree:draw`. */
export const TREE_PREFS_KEY = 'draw'

/** A set of values other code can read and watch. */
interface Watched<T> {
  get(): T
  set(next: T): void
  subscribe(cb: () => void): () => void
}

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

/** A drawing open in an editor, as far as another part may save it. */
export interface OpenDrawing {
  flush(): Promise<void>
  getState(): SaveState
}

/** What the parts of one provider share between themselves; none of it leaves the page. */
export interface DrawSession {
  /** Folders made in this session: the workspace stores drawings, not empty folders. */
  folders: Watched<ReadonlySet<string>>
  /** Raised after every action, so a list reloads at once instead of at its next tick. */
  listStale: { emit(): void; subscribe(cb: () => void): () => void }
  /** The drawings open in a `DrawDocument` now, so a tab saves one before it closes. */
  documents: Map<DrawingId, OpenDrawing>
}

function createSession(): DrawSession {
  const listeners = new Set<() => void>()
  return {
    folders: watched<ReadonlySet<string>>(new Set()),
    documents: new Map(),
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
   * Where the tree's favourites, hidden nodes and open folders, the recents and the tabs live; the device's
   * `localStorage` without it.
   */
  storage?: StorageLike | undefined
  /**
   * Mounts basalt-ui's `ToastHost`, which shows "Moved to trash" and its Undo. Leave it off where the app
   * renders its own: basalt-ui connects one host per page, and a second one replaces the first.
   */
  toasts?: boolean | undefined
  children: ReactNode
}

export interface DrawContextValue {
  workspace: Workspace
  hrefFor: (id: DrawingId) => LinkHref
  previews?: PreviewStore
  storage?: StorageLike
  /**
   * The drawing tree's remembered state. basalt-ui keeps one store per key for the whole page, so the
   * `storage` of the first provider to mount wins for the key.
   */
  prefs: TreePrefs
  /** The recently opened drawings; `recordOpened` writes it, a move rewrites it. */
  recents: ReturnType<typeof recentStore>
  /** The open tabs; `DrawTabs` writes it, a move rewrites it. */
  tabs: ReturnType<typeof tabsStore>
  session: DrawSession
}

export const defaultHrefFor = (id: DrawingId): LinkHref => inAppHref(`/d/${encodeURIComponent(id)}`)

const DrawContext = createContext<DrawContextValue | null>(null)

export function DrawProvider(props: DrawProviderProps): ReactElement {
  const { workspace, hrefFor = defaultHrefFor, previews, storage, toasts = false, children } = props
  const [session] = useState(createSession)
  const value: DrawContextValue = {
    workspace,
    hrefFor,
    prefs: treePrefs(TREE_PREFS_KEY, storage === undefined ? {} : { storage }),
    recents: recentStore(storage),
    tabs: tabsStore(storage),
    session,
    ...(previews !== undefined && { previews }),
    ...(storage !== undefined && { storage }),
  }
  return (
    <DrawContext.Provider value={value}>
      {children}
      {toasts && <ToastHost />}
    </DrawContext.Provider>
  )
}

/** The provider's seams; throws outside a `DrawProvider`. */
export function useDraw(): DrawContextValue {
  const value = useContext(DrawContext)
  if (value === null) throw new Error('useDraw() must be called inside a <DrawProvider>')
  return value
}
