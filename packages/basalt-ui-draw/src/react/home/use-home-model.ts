// What the home page shows: the drawings of the listing, sorted and narrowed by name, the favourites (the
// tree's own list) and the recently opened. The sort and the view are remembered on the device.

import { useDrawList } from '../actions.js'
import { useDraw } from '../draw-context.js'
import type { DrawingEntry, DrawingId, Rev } from '../../core/index.js'
import { displayName, folderOf } from '../tree-model.js'
import { useDetails } from './use-details.js'
import { useDrawHomeControls } from './use-home-controls.js'
import type { DrawHomeControls, HomeSort, HomeViewMode } from './use-home-controls.js'

export type { DrawHomeControls, HomeSort, HomeViewMode }

export interface HomeDrawing {
  id: DrawingId
  rev: Rev
  name: string
  /** `null` at the top, which a table draws as a dash. */
  folder: string | null
  /** ISO time of the last content change. */
  updatedAt: string
  /** Bytes of the file. */
  size: number
  /** From the `details` seam, once read. */
  elements?: number | undefined
  /** From the `details` seam, once read, and only if the host writes one. */
  summary?: string | undefined
  /** When this device last opened it, epoch ms; `null` if never. */
  openedAt: number | null
  favourite: boolean
}

export interface HomeOpened extends HomeDrawing {
  /** When this device opened it, epoch ms. */
  openedAt: number
}

export interface HomeModel extends Omit<DrawHomeControls, 'create'> {
  /** `failed` only while no listing was ever read. */
  status: 'loading' | 'failed' | 'ready'
  /** How many drawings there are, before the filter. */
  total: number
  /** Every drawing whose name matches the filter, in the chosen order. */
  drawings: HomeDrawing[]
  favourites: HomeDrawing[]
  /** Newest opening first. */
  recent: HomeOpened[]
  isFavourite(id: DrawingId): boolean
  toggleFavourite(id: DrawingId): void
  /** The clock of the listing, for relative times. */
  now: number
  refresh(): void
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

const ORDER: Record<HomeSort, (a: HomeDrawing, b: HomeDrawing) => number> = {
  // ISO times of one store compare as text; newest first
  modified: (a, b) => b.updatedAt.localeCompare(a.updatedAt) || collator.compare(a.id, b.id),
  name: (a, b) => collator.compare(a.name, b.name) || collator.compare(a.id, b.id),
}

export function useHomeModel(): HomeModel {
  const { prefs, recents } = useDraw()
  const { listing, error, readAt, refresh } = useDrawList()
  const { query, setQuery, sort, setSort, view, setView } = useDrawHomeControls()
  const detailsOf = useDetails(listing?.drawings, readAt)
  const [{ favorites }] = prefs.useValue()
  const [opened] = recents.useValue()

  const starred = new Set(favorites)
  const openedAt = new Map(opened.map(({ id, at }) => [id, at]))
  const toDrawing = (entry: DrawingEntry): HomeDrawing => {
    const details = detailsOf(entry.id)
    return {
      id: entry.id,
      rev: entry.rev,
      name: displayName(entry.id),
      folder: folderOf(entry.id) || null,
      updatedAt: entry.updatedAt,
      size: entry.size,
      elements: details?.elements,
      summary: details?.summary,
      openedAt: openedAt.get(entry.id) ?? null,
      favourite: starred.has(entry.id),
    }
  }

  const all = (listing?.drawings ?? []).map(toDrawing)
  const needle = query.trim().toLocaleLowerCase()
  const drawings = all
    .filter((drawing) => drawing.name.toLocaleLowerCase().includes(needle))
    .toSorted(ORDER[sort])
  const byId = new Map(drawings.map((drawing) => [drawing.id, drawing]))

  return {
    status: listing !== null ? 'ready' : error === null ? 'loading' : 'failed',
    total: all.length,
    drawings,
    favourites: drawings.filter((drawing) => drawing.favourite),
    // an id that is trashed or gone has no row, and comes back with its drawing
    recent: opened.flatMap(({ id, at }) => {
      const drawing = byId.get(id)
      return drawing === undefined ? [] : [{ ...drawing, openedAt: at }]
    }),
    query,
    setQuery,
    sort,
    setSort,
    view,
    setView,
    isFavourite: (id) => starred.has(id),
    toggleFavourite: (id) =>
      prefs.set((old) => ({
        ...old,
        favorites: old.favorites.includes(id)
          ? old.favorites.filter((other) => other !== id)
          : [...old.favorites, id],
      })),
    now: readAt,
    refresh,
  }
}
