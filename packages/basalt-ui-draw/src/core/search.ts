// Full-text search over the drawings of a Workspace: a MiniSearch index of each drawing's name and text. Pure core,
// so a server, a browser and the CLI rank the same way. Nothing is persisted: the index is rebuilt by reading.

import MiniSearch from 'minisearch'
import type { SearchResult } from 'minisearch'
import type { DrawingFile } from './format.js'
import { extractText } from './outline.js'
import { WorkspaceError } from './workspace.js'
import type { DrawingId, Workspace } from './workspace.js'

export type MatchField = 'name' | 'text'

export interface SearchHit {
  id: DrawingId
  score: number
  name: string
  /** At most 80 characters around the first matching term; the start of the text when only the name matched. */
  snippet: string
  /** The fields a query term matched in. */
  match: MatchField[]
}

export interface SearchQuery {
  /** Best hits kept; defaults to 20. */
  limit?: number
  /** Keeps only the drawings inside this folder. */
  folder?: string
}

export interface BuildSearchOptions {
  /** Reads in flight at once; defaults to 8. */
  concurrency?: number
}

export interface SearchIndex {
  /** Indexes a drawing under `id`, replacing an earlier entry of that id. */
  add(id: DrawingId, doc: DrawingFile): void
  remove(id: DrawingId): void
  /** Best first. A blank query returns no hits. */
  search(query: string, options?: SearchQuery): SearchHit[]
  readonly size: number
}

interface Indexed {
  id: string
  name: string
  text: string
}

const DEFAULT_LIMIT = 20
const DEFAULT_CONCURRENCY = 8
const SNIPPET_LENGTH = 80
const SNIPPET_LEAD = 30
const EXTENSION = '.excalidraw'
const SEPARATOR_RE = /[-_/]/g
const WHITESPACE_RE = /\s+/g

function nameOf(id: DrawingId): string {
  const file = id.slice(id.lastIndexOf('/') + 1)
  const base = file.endsWith(EXTENSION) ? file.slice(0, -EXTENSION.length) : file
  return base.replace(SEPARATOR_RE, ' ')
}

function collapse(text: string): string {
  return text.replace(WHITESPACE_RE, ' ').trim()
}

function snippetOf(text: string, terms: string[], inText: boolean): string {
  const flat = collapse(text)
  if (!inText) return flat.slice(0, SNIPPET_LENGTH).trim()
  const lower = flat.toLowerCase()
  const positions = terms.map((term) => lower.indexOf(term)).filter((at) => at >= 0)
  const first = positions.length > 0 ? Math.min(...positions) : 0
  const start = Math.max(0, first - SNIPPET_LEAD)
  return flat.slice(start, start + SNIPPET_LENGTH).trim()
}

export function createSearchIndex(): SearchIndex {
  const miniSearch = new MiniSearch<Indexed>({
    idField: 'id',
    fields: ['name', 'text'],
    storeFields: ['id', 'name'],
    searchOptions: {
      boost: { name: 2 },
      prefix: true,
      fuzzy: 0.2,
      combineWith: 'AND',
    },
  })
  // The stored text the snippet is cut from; MiniSearch stores only the fields named above.
  const texts = new Map<DrawingId, string>()

  const discard = (id: DrawingId): void => {
    if (miniSearch.has(id)) miniSearch.discard(id)
    texts.delete(id)
  }

  const toHit = (result: SearchResult): SearchHit => {
    const id = String(result.id)
    const fields = new Set(Object.values(result.match).flat())
    const match = (['name', 'text'] as const).filter((field) => fields.has(field))
    return {
      id,
      score: result.score,
      name: String(result['name']),
      snippet: snippetOf(texts.get(id) ?? '', Object.keys(result.match), match.includes('text')),
      match,
    }
  }

  return {
    add(id, doc) {
      discard(id)
      const text = extractText(doc).join('\n')
      miniSearch.add({ id, name: nameOf(id), text })
      texts.set(id, text)
    },
    remove(id) {
      discard(id)
    },
    search(query, options = {}) {
      if (query.trim() === '') return []
      const { limit = DEFAULT_LIMIT, folder } = options
      const prefix = folder === undefined ? undefined : `${folder}/`
      const results = miniSearch.search(query, {
        filter: (result) => prefix === undefined || String(result.id).startsWith(prefix),
      })
      return results.slice(0, limit).map(toHit)
    },
    get size() {
      return miniSearch.documentCount
    },
  }
}

/** Only a drawing that is gone or does not parse is skipped; any other failure is the caller's. */
function unreadable(error: unknown): boolean {
  return (
    error instanceof WorkspaceError && (error.code === 'invalid-file' || error.code === 'not-found')
  )
}

/** Reads every drawing of the workspace into a new index, with at most `concurrency` reads in flight. */
export async function buildSearchIndex(
  workspace: Workspace,
  options: BuildSearchOptions = {},
): Promise<SearchIndex> {
  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY)
  const index = createSearchIndex()
  const { drawings } = await workspace.list()
  const pending = drawings.map((entry) => entry.id)

  const worker = async (): Promise<void> => {
    for (let id = pending.shift(); id !== undefined; id = pending.shift()) {
      try {
        const { doc } = await workspace.read(id)
        index.add(id, doc)
      } catch (error) {
        if (!unreadable(error)) throw error
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, pending.length) }, worker))
  return index
}

/** Brings one drawing up to date: read and add it, or remove it when it is gone or no longer parses. */
export async function refreshSearchIndex(
  index: SearchIndex,
  workspace: Workspace,
  id: DrawingId,
): Promise<void> {
  try {
    const { doc } = await workspace.read(id)
    index.add(id, doc)
  } catch (error) {
    if (!unreadable(error)) throw error
    index.remove(id)
  }
}

/** Builds an index over the workspace and searches it once; for one-shot callers such as the CLI. */
export async function searchWorkspace(
  workspace: Workspace,
  query: string,
  options: SearchQuery & BuildSearchOptions = {},
): Promise<SearchHit[]> {
  const index = await buildSearchIndex(workspace, options)
  return index.search(query, options)
}
