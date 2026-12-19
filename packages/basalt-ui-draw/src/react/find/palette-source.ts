// The drawings as one source of basalt-ui's command palette, which owns the debounce, the abort, the row
// limit and the recents; this file only maps a hit to a row.

import type { LinkHref } from 'basalt-ui'
import type { DrawContextValue } from '../DrawProvider.js'
import { folderOf } from '../tree-model.js'
import { drawSearcherOf } from './searcher.js'

/**
 * The shape of basalt-ui's `PaletteSource` and its `PaletteResult`, written here because the package's profile
 * (`parts`) may not import `basalt-ui/shell`; a value of it is a `PaletteSource` for the app's palette.
 */
export interface DrawPaletteSource {
  id: string
  label: string
  search(
    query: string,
    signal: AbortSignal,
  ): Promise<
    readonly {
      id: string
      title: string
      kind: string
      detail: string
      reference?: string
      to: LinkHref
    }[]
  >
  limit: number
  recents: number
}

export const PALETTE_SOURCE_ID = 'draw-drawings'
const LIMIT = 8
const RECENTS = 5

/**
 * `drawPaletteSource(useDraw())`: a palette source is built beside the provider, not under it, so it takes
 * the two seams it needs. The index is the one the search box uses.
 */
export function drawPaletteSource(
  draw: Pick<DrawContextValue, 'workspace' | 'hrefFor'>,
): DrawPaletteSource {
  const searcher = drawSearcherOf(draw.workspace)
  return {
    id: PALETTE_SOURCE_ID,
    label: 'Drawings',
    limit: LIMIT,
    recents: RECENTS,
    async search(query, signal) {
      const results = await searcher.search(query, { signal, limit: LIMIT })
      return results.map((result) => ({
        id: result.id,
        title: result.title,
        kind: 'Drawing',
        detail: result.snippet,
        // Two drawings of one name in different folders are told apart by it.
        ...(folderOf(result.id) !== '' && { reference: folderOf(result.id) }),
        to: draw.hrefFor(result.id),
      }))
    },
  }
}
