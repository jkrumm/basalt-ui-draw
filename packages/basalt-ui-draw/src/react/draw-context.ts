// The context of `DrawProvider` and the hook that reads it, apart from the provider: a part that needs only the
// workspace (`RevisionPanel`) imports this file and so does not pull in the tree's store that the provider builds.

import type { LinkHref, StorageLike } from 'basalt-ui'
import type { TreePrefs } from 'basalt-ui/ui/tree'
import { createContext, useContext } from 'react'
import type { DrawingId, Rev, Workspace } from '../core/index.js'
import type { recentStore } from './home/recent.js'
import type { PreviewFormat } from './save/preview.js'
import type { Autosaver, SaveState } from './save/use-autosave.js'
import type { tabsStore } from './tabs/tab-state.js'
import type { FoldersMode } from './tree-model.js'

/** A stored thumbnail: the URL of its image and the `PREVIEW_FORMAT` it was made in. */
export interface StoredPreview {
  url: string
  format: PreviewFormat
}

/**
 * Where a host keeps the thumbnails of drawings, by the rev they were drawn from. `put` receives the format the image
 * was made in and the host keeps it beside the image; `get` returns it back, and a bare URL is an image of format 1.
 */
export interface PreviewStore {
  get(id: DrawingId, rev: Rev): Promise<string | StoredPreview | undefined>
  put(id: DrawingId, rev: Rev, blob: Blob, format: PreviewFormat): Promise<void>
  /** A store that can tell of a new image: a card that shows none asks again at once, else within a minute. */
  subscribe?(listener: () => void): () => void
}

/** What a host knows of a drawing beyond its file: shown on the home page's card and table. */
export interface DrawingDetails {
  /** How many elements the drawing holds. */
  elements: number
  /** A line or two on what the drawing shows, plain text; a host that writes none leaves it out. */
  summary?: string | undefined
}

/** Where a host reads the details of a drawing, by the rev they describe. */
export interface DetailsStore {
  get(id: DrawingId, rev: Rev): Promise<DrawingDetails | undefined>
}

/** A set of values other code can read and watch. */
export interface Watched<T> {
  get(): T
  set(next: T): void
  subscribe(cb: () => void): () => void
}

/** A drawing open in an editor, as far as another part may save it. */
export interface OpenDrawing {
  flush(): Promise<void>
  getState(): SaveState
}

/** An entry of the session: `DrawDocument` adds the saver, so an unsaved drawing opens again with its changes. */
export interface HeldDrawing extends OpenDrawing {
  saver?: Autosaver
  /** An editor shows it now. */
  shown?: boolean
}

/** What the parts of one provider share between themselves; none of it leaves the page. */
export interface DrawSession {
  /** Folders made in this session: the workspace stores drawings, not empty folders. */
  folders: Watched<ReadonlySet<string>>
  /** Raised after every action, so a list reloads at once instead of at its next tick. */
  listStale: { emit(): void; subscribe(cb: () => void): () => void }
  /**
   * The drawings open in a `DrawDocument` now and the closed ones that are not saved yet, so a tab saves one before it
   * closes. One map per workspace, whichever provider shows it.
   */
  documents: Map<DrawingId, HeldDrawing>
  /** The home page's filter text, so a host's own controls and the inline toolbar read one value. */
  filter: Watched<string>
  /** The details read so far, the newest rev of each drawing: one read per id and rev in a session. */
  details: Map<DrawingId, { rev: Rev; details: DrawingDetails }>
}

export interface DrawContextValue {
  workspace: Workspace
  /**
   * Which folders the tree shows and where a new drawing on the home page lands: `all`, or `with-drawings`
   * for a workspace that holds more than drawings (see `defaultFolderOf`).
   */
  folders: FoldersMode
  hrefFor: (id: DrawingId) => LinkHref
  previews?: PreviewStore
  details?: DetailsStore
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

export const DrawContext = createContext<DrawContextValue | null>(null)

const OUTSIDE = 'useDraw() must be called inside a <DrawProvider>'

/** The provider's seams; throws outside a `DrawProvider`. */
export function useDraw(): DrawContextValue {
  const value = useContext(DrawContext)
  if (value === null) throw new Error(OUTSIDE)
  return value
}

/**
 * The workspace a part reads: `explicit` where the host passes it, else the provider's. A part that sits in a
 * shell slot outside the provider takes it as a prop, so the provider need only wrap the drawing page.
 */
export function useDrawWorkspace(explicit?: Workspace): Workspace {
  const value = useContext(DrawContext)
  const workspace = explicit ?? value?.workspace
  if (workspace === undefined) throw new Error(OUTSIDE)
  return workspace
}
