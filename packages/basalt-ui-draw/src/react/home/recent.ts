// The drawings this device opened last. The route records an opening; the home page lists them.

import { persisted } from 'basalt-ui'
import type { Persisted, StorageLike } from 'basalt-ui'
import type { DrawingId } from '../../core/index.js'

export interface Opened {
  id: DrawingId
  /** When it was opened, epoch ms. */
  at: number
}

/** How many openings are remembered; the list shows fewer, so a trashed drawing leaves no gap. */
export const MAX_OPENED = 20

const none: Opened[] = []

/** The key of the recently opened list: `basalt:draw:recent`. */
export const RECENTS_KEY = 'draw:recent'

/**
 * The store behind the list: `basalt:draw:recent`. basalt-ui keeps one per key for the page, so the storage
 * of the first caller wins; `DrawProvider` calls it first, with its own.
 */
export function recentStore(storage?: StorageLike): Persisted<Opened[]> {
  return persisted<Opened[]>(RECENTS_KEY, {
    version: 1,
    initial: none,
    ...(storage !== undefined && { storage }),
  })
}

/** Puts `id` on top of the recently opened list. Call it from an effect of a route under a `DrawProvider`. */
export function recordOpened(id: DrawingId): void {
  recentStore().set((list) =>
    [{ id, at: Date.now() }, ...list.filter((entry) => entry.id !== id)].slice(0, MAX_OPENED),
  )
}
