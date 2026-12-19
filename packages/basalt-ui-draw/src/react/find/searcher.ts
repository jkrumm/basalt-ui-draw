// The drawing search both the search box and the palette share: one index per workspace, built on the first
// query and brought up to date by rev on the ones after it. Nothing here renders; `use-search.ts` and
// `palette-source.ts` are its two callers.

import { createSearchIndex, refreshSearchIndex } from '../../core/index.js'
import type { DrawingId, Rev, SearchIndex, Workspace } from '../../core/index.js'

export interface DrawSearchResult {
  id: DrawingId
  title: string
  /** Around the first matching word; the match is not marked, the view does that. */
  snippet: string
  score: number
}

export interface SearchOptions {
  /** A newer query aborts the older: its search rejects with the signal's reason. */
  signal: AbortSignal
  /** Best results kept; defaults to 20. */
  limit?: number
}

export interface DrawSearcher {
  search(query: string, options: SearchOptions): Promise<DrawSearchResult[]>
  /** The number of drawings being read into the index now, `null` when none is. */
  indexing(): number | null
  subscribe(cb: () => void): () => void
}

/** Reads in flight at once while the index is brought up to date. */
const CONCURRENCY = 8

export function createDrawSearcher(workspace: Workspace): DrawSearcher {
  const index: SearchIndex = createSearchIndex()
  const revs = new Map<DrawingId, Rev>()
  const listeners = new Set<() => void>()
  let reading: number | null = null
  // The sync running now, and the one queued behind it for the queries that arrived while it ran.
  let current: Promise<void> | undefined
  let next: Promise<void> | undefined

  const announce = (count: number | null): void => {
    reading = count
    for (const listener of listeners) listener()
  }

  async function sync(): Promise<void> {
    const { drawings } = await workspace.list()
    const live = new Set(drawings.map((entry) => entry.id))
    for (const id of revs.keys()) {
      if (live.has(id)) continue
      index.remove(id)
      revs.delete(id)
    }
    const stale = drawings.filter((entry) => revs.get(entry.id) !== entry.rev)
    if (stale.length === 0) return
    announce(stale.length)
    try {
      const pending = [...stale]
      const worker = async (): Promise<void> => {
        for (let entry = pending.shift(); entry !== undefined; entry = pending.shift()) {
          await refreshSearchIndex(index, workspace, entry.id)
          revs.set(entry.id, entry.rev)
        }
      }
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, stale.length) }, worker))
    } finally {
      announce(null)
    }
  }

  const start = (): Promise<void> => {
    const run = sync().finally(() => {
      // While a sync is queued behind this one `current` stays, so no query starts a second one beside it.
      if (current === run && next === undefined) current = undefined
    })
    current = run
    return run
  }

  // One sync at a time. The list a running sync took is older than a query that arrives meanwhile, so that
  // query waits for one more sync, which every query that arrives during the first one shares.
  const upToDate = (): Promise<void> => {
    if (current === undefined) return start()
    next ??= current
      .catch(() => {})
      .then(() => {
        next = undefined
        return start()
      })
    return next
  }

  return {
    async search(query, { signal, limit }) {
      signal.throwIfAborted()
      if (query.trim() === '') return []
      await upToDate()
      signal.throwIfAborted()
      return index
        .search(query, limit === undefined ? {} : { limit })
        .map((hit) => ({ id: hit.id, title: hit.name, snippet: hit.snippet, score: hit.score }))
    },
    indexing: () => reading,
    subscribe(cb) {
      listeners.add(cb)
      return () => void listeners.delete(cb)
    },
  }
}

const searchers = new WeakMap<Workspace, DrawSearcher>()

/** The workspace's one searcher, so the search box and the palette build one index between them. */
export function drawSearcherOf(workspace: Workspace): DrawSearcher {
  let searcher = searchers.get(workspace)
  if (searcher === undefined) {
    searcher = createDrawSearcher(workspace)
    searchers.set(workspace, searcher)
  }
  return searcher
}
