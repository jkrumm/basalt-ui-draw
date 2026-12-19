// The search of the drawings as a hook: a query rests for 150 ms, then goes to the workspace's one index; a
// newer query aborts the older. The debounce is the palette's own, so the box and the palette behave alike.

import { useEffect, useState, useSyncExternalStore } from 'react'
import { useDraw } from '../DrawProvider.js'
import { drawSearcherOf } from './searcher.js'
import type { DrawSearchResult } from './searcher.js'

export type { DrawSearchResult } from './searcher.js'

/** How long a query rests before it is sent. */
export const SEARCH_DEBOUNCE_MS = 150

export interface DrawSearchState {
  /** The results of the last answered query; they stay while a newer one is on its way. */
  results: readonly DrawSearchResult[]
  /** A query is waiting to be sent or answered. */
  pending: boolean
  /** The number of drawings being read into the index, `null` when none is: "Indexing N drawings". */
  indexing: number | null
  /** The last failed search; cleared by the next answer. */
  error: unknown
}

interface Answer {
  query: string
  results: readonly DrawSearchResult[]
  error: unknown
}

const none: readonly DrawSearchResult[] = []
const unanswered: Answer = { query: '', results: none, error: null }

export function useDrawSearch(query: string, options: { limit?: number } = {}): DrawSearchState {
  const { workspace } = useDraw()
  const { limit } = options
  const searcher = drawSearcherOf(workspace)
  const indexing = useSyncExternalStore(searcher.subscribe, searcher.indexing, searcher.indexing)
  const [answer, setAnswer] = useState<Answer>(unanswered)
  const text = query.trim()

  useEffect(() => {
    if (text === '') return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      searcher
        .search(text, { signal: controller.signal, ...(limit !== undefined && { limit }) })
        .then(
          (results) => setAnswer({ query: text, results, error: null }),
          (error: unknown) => {
            if (controller.signal.aborted) return
            setAnswer({ query: text, results: none, error })
          },
        )
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [searcher, text, limit])

  if (text === '') return { results: none, pending: false, indexing, error: null }
  return {
    results: answer.results,
    pending: answer.query !== text,
    indexing,
    error: answer.error,
  }
}
