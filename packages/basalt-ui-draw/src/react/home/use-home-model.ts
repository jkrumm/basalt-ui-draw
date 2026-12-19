// What the home page shows: the drawings of the listing, sorted and narrowed by name, the favourites (the
// tree's own list) and the recently opened. The sort and the view are remembered on the device.

import { persisted, useControl } from 'basalt-ui'
import type { StorageLike } from 'basalt-ui'
import { useLocalControl } from 'basalt-ui/controls'
import type { DrawingEntry, DrawingId, Rev } from '../../core/index.js'
import { useDrawList } from '../actions.js'
import { useDraw } from '../DrawProvider.js'
import { displayName, folderOf } from '../tree-model.js'

export type HomeSort = 'modified' | 'name'
export type HomeViewMode = 'grid' | 'list'

export interface HomeDrawing {
  id: DrawingId
  rev: Rev
  name: string
  /** `null` at the top, which a table draws as a dash. */
  folder: string | null
  /** ISO time of the last content change. */
  updatedAt: string
}

export interface HomeOpened extends HomeDrawing {
  /** When this device opened it, epoch ms. */
  openedAt: number
}

export interface HomeModel {
  /** `failed` only while no listing was ever read. */
  status: 'loading' | 'failed' | 'ready'
  /** How many drawings there are, before the filter. */
  total: number
  /** Every drawing whose name matches the filter, in the chosen order. */
  drawings: HomeDrawing[]
  favourites: HomeDrawing[]
  /** Newest opening first. */
  recent: HomeOpened[]
  query: string
  setQuery(query: string): void
  sort: HomeSort
  setSort(sort: HomeSort): void
  view: HomeViewMode
  setView(view: HomeViewMode): void
  isFavourite(id: DrawingId): boolean
  toggleFavourite(id: DrawingId): void
  /** The clock of the listing, for relative times. */
  now: number
  refresh(): void
}

interface HomeState {
  sort: HomeSort
  view: HomeViewMode
}

const initialHome: HomeState = { sort: 'modified', view: 'grid' }

function homeStore(storage: StorageLike | undefined) {
  return persisted<HomeState>('draw:home', {
    version: 1,
    initial: initialHome,
    ...(storage !== undefined && { storage }),
  })
}

const toDrawing = (entry: DrawingEntry): HomeDrawing => ({
  id: entry.id,
  rev: entry.rev,
  name: displayName(entry.id),
  folder: folderOf(entry.id) || null,
  updatedAt: entry.updatedAt,
})

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

const ORDER: Record<HomeSort, (a: HomeDrawing, b: HomeDrawing) => number> = {
  // ISO times of one store compare as text; newest first
  modified: (a, b) => b.updatedAt.localeCompare(a.updatedAt) || collator.compare(a.id, b.id),
  name: (a, b) => collator.compare(a.name, b.name) || collator.compare(a.id, b.id),
}

export function useHomeModel(): HomeModel {
  const { prefs, recents, storage } = useDraw()
  const { listing, error, readAt, refresh } = useDrawList()
  const stored = homeStore(storage)
  const filter = useLocalControl('')
  const [home, setHome] = useControl(stored)
  const [query, setQuery] = useControl(filter)
  const [{ favorites }] = prefs.useValue()
  const [opened] = recents.useValue()

  const all = (listing?.drawings ?? []).map(toDrawing)
  const needle = query.trim().toLocaleLowerCase()
  const drawings = all
    .filter((drawing) => drawing.name.toLocaleLowerCase().includes(needle))
    .toSorted(ORDER[home.sort])
  const byId = new Map(drawings.map((drawing) => [drawing.id, drawing]))
  const starred = new Set(favorites)

  return {
    status: listing !== null ? 'ready' : error === null ? 'loading' : 'failed',
    total: all.length,
    drawings,
    favourites: drawings.filter((drawing) => starred.has(drawing.id)),
    // an id that is trashed or gone has no row, and comes back with its drawing
    recent: opened.flatMap(({ id, at }) => {
      const drawing = byId.get(id)
      return drawing === undefined ? [] : [{ ...drawing, openedAt: at }]
    }),
    query,
    setQuery,
    sort: home.sort,
    setSort: (sort) => setHome((old) => ({ ...old, sort })),
    view: home.view,
    setView: (view) => setHome((old) => ({ ...old, view })),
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
