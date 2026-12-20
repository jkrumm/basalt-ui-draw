// The drawings held open in tabs and those closed last: the state behind `DrawTabs`, and what a move rewrites.

import { persisted } from 'basalt-ui'
import type { Persisted, StorageLike } from 'basalt-ui'
import type { DrawingId } from '../../core/index.js'

export interface TabsState {
  /** The tabs in the order of the strip; the pinned ones come first. */
  open: DrawingId[]
  pinned: DrawingId[]
  active: DrawingId | null
  /** Closed last first. */
  closed: DrawingId[]
}

/** How many closed tabs can be reopened. */
export const MAX_CLOSED = 20

const none: TabsState = { open: [], pinned: [], active: null, closed: [] }

/** The key of the open tabs: `basalt:draw:tabs`. */
export const TABS_KEY = 'draw:tabs'

/**
 * The store behind the tabs: `basalt:draw:tabs`. basalt-ui keeps one per key for the page, so the storage
 * of the first caller wins; `DrawProvider` calls it first, with its own.
 */
export function tabsStore(storage?: StorageLike): Persisted<TabsState> {
  return persisted<TabsState>(TABS_KEY, {
    version: 1,
    initial: none,
    ...(storage !== undefined && { storage }),
  })
}

/** Shows `id`, in a new tab at the end when it has none. */
export function openTab(state: TabsState, id: DrawingId): TabsState {
  if (state.active === id && state.open.includes(id)) return state
  return {
    ...state,
    open: state.open.includes(id) ? state.open : [...state.open, id],
    active: id,
    closed: state.closed.filter((other) => other !== id),
  }
}

/** Removes the tab; a shown one hands over to its right neighbour, else the left one. */
export function closeTab(state: TabsState, id: DrawingId, remember: boolean): TabsState {
  const at = state.open.indexOf(id)
  if (at < 0) return state
  return {
    open: state.open.filter((other) => other !== id),
    pinned: state.pinned.filter((other) => other !== id),
    active: state.active === id ? (state.open[at + 1] ?? state.open[at - 1] ?? null) : state.active,
    closed: remember
      ? [id, ...state.closed.filter((other) => other !== id)].slice(0, MAX_CLOSED)
      : state.closed,
  }
}

/** Pins or unpins; the tab goes to where the pinned ones end. */
export function pinTab(state: TabsState, id: DrawingId, pin: boolean): TabsState {
  if (!state.open.includes(id)) return state
  const others = state.pinned.filter((other) => other !== id)
  const rest = state.open.filter((other) => other !== id)
  return {
    ...state,
    pinned: pin ? [...others, id] : others,
    open: [...rest.slice(0, others.length), id, ...rest.slice(others.length)],
  }
}

export function moveTab(state: TabsState, id: DrawingId, to: number): TabsState {
  if (!state.open.includes(id)) return state
  const rest = state.open.filter((other) => other !== id)
  return { ...state, open: [...rest.slice(0, to), id, ...rest.slice(to)] }
}

/** The state after drawings moved; `rename` returns the id itself for one that stayed. */
export function renameTabs(state: TabsState, rename: (id: DrawingId) => DrawingId): TabsState {
  if ([...state.open, ...state.closed].every((id) => rename(id) === id)) return state
  // a tab that was left at the new id (its drawing gone) folds into the one that moved there
  const renamed = (ids: readonly DrawingId[]): DrawingId[] => [...new Set(ids.map(rename))]
  const open = renamed(state.open)
  const pinned = renamed(state.pinned)
  return {
    open: [
      ...open.filter((id) => pinned.includes(id)),
      ...open.filter((id) => !pinned.includes(id)),
    ],
    pinned,
    active: state.active === null ? null : rename(state.active),
    closed: renamed(state.closed).filter((id) => !open.includes(id)),
  }
}
