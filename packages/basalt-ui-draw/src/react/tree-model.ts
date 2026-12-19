// The pure part of the drawing tree: the nodes built from a listing, the names an id is made of, and the
// rewrite of a tree's remembered state when ids move. No React and no I/O, so it is tested on its own.

import type { TreePrefsState } from 'basalt-ui/ui/tree'
import type { DrawingEntry, DrawingId, Listing } from '../core/index.js'

export const DRAWING_EXTENSION = '.excalidraw'

export interface DrawNode {
  /** A drawing's id, or a folder's path (`a/b`, no trailing slash). */
  id: string
  /** What the row shows: a drawing's file name without the extension, a folder's last segment. */
  name: string
  kind: 'folder' | 'drawing'
  /** Folders only; empty for a folder with no drawing yet. */
  children?: DrawNode[]
  entry?: DrawingEntry
}

/** `a/b/c.excalidraw` gives `a/b`; a top-level id gives `''`. */
export function folderOf(id: string): string {
  const cut = id.lastIndexOf('/')
  return cut < 0 ? '' : id.slice(0, cut)
}

/** The last segment: `a/b/c.excalidraw` gives `c.excalidraw`. */
export function baseName(id: string): string {
  return id.slice(id.lastIndexOf('/') + 1)
}

export function joinId(folder: string, name: string): string {
  return folder === '' ? name : `${folder}/${name}`
}

/** The file name a typed name stands for: the extension is added when it is missing. */
export function withExtension(name: string): string {
  return name.endsWith(DRAWING_EXTENSION) ? name : `${name}${DRAWING_EXTENSION}`
}

export function displayName(id: string): string {
  const base = baseName(id)
  return base.endsWith(DRAWING_EXTENSION) ? base.slice(0, -DRAWING_EXTENSION.length) : base
}

/** True when `id` is `folder` or lies below it. */
export function isUnder(id: string, folder: string): boolean {
  return id === folder || id.startsWith(`${folder}/`)
}

function byName(a: DrawNode, b: DrawNode): number {
  if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1
  return a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' })
}

/**
 * The tree of a listing: every folder named by a drawing, by the listing or by `sessionFolders` (folders
 * made in this session, which no drawing holds yet). Folders first, then drawings, each by name.
 */
export function buildTree(listing: Listing, sessionFolders: Iterable<string> = []): DrawNode[] {
  const roots: DrawNode[] = []
  const folders = new Map<string, DrawNode>()

  const folder = (path: string): DrawNode => {
    const found = folders.get(path)
    if (found !== undefined) return found
    const node: DrawNode = { id: path, name: baseName(path), kind: 'folder', children: [] }
    folders.set(path, node)
    const parent = folderOf(path)
    ;(parent === '' ? roots : (folder(parent).children ?? [])).push(node)
    return node
  }

  for (const path of [...listing.folders, ...sessionFolders]) {
    if (path !== '') folder(path)
  }
  for (const entry of listing.drawings) {
    const node: DrawNode = { id: entry.id, name: displayName(entry.id), kind: 'drawing', entry }
    const parent = folderOf(entry.id)
    ;(parent === '' ? roots : (folder(parent).children ?? [])).push(node)
  }

  const sort = (nodes: DrawNode[]): DrawNode[] =>
    nodes
      .map((node) =>
        node.children === undefined ? node : { ...node, children: sort(node.children) },
      )
      .toSorted(byName)
  return sort(roots)
}

/** The ids of every drawing at or below `folder`. */
export function drawingsUnder(listing: Listing, folder: string): DrawingId[] {
  return listing.drawings.filter((entry) => isUnder(entry.id, folder)).map((entry) => entry.id)
}

/** `base`, then `base 2`, `base 3`...: the first name `taken` does not hold. */
export function uniqueName(base: string, taken: (name: string) => boolean): string {
  if (!taken(base)) return base
  for (let n = 2; ; n += 1) {
    const candidate = `${base} ${n}`
    if (!taken(candidate)) return candidate
  }
}

/**
 * A tree's remembered state with its ids passed through `rename` (which returns the id itself when it
 * does not move). The same state, by reference, when nothing changed.
 */
export function rewritePrefs(
  state: TreePrefsState,
  rename: (id: string) => string,
): TreePrefsState {
  let changed = false
  const list = (ids: readonly string[]): string[] => {
    const next = [...new Set(ids.map(rename))]
    if (next.length !== ids.length || next.some((id, i) => id !== ids[i])) changed = true
    return next
  }
  const keys = <V>(record: Readonly<Record<string, V>>): Record<string, V> => {
    const next: Record<string, V> = {}
    for (const [id, value] of Object.entries(record)) {
      const to = rename(id)
      if (to !== id) changed = true
      next[to] = value
    }
    return next
  }
  const next: TreePrefsState = {
    ...state,
    favorites: list(state.favorites),
    hidden: list(state.hidden),
    icons: keys(state.icons),
    colors: keys(state.colors),
    expanded: state.expanded === null ? null : list(state.expanded),
  }
  return changed ? next : state
}
