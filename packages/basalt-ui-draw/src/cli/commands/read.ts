// The commands that only read: the outline of a drawing, its history and the search over all of them.

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  WorkspaceError,
  createSearchIndex,
  outlineDrawing,
  searchWorkspace,
  serialiseDrawing,
} from '../../core/index.js'
import type { DrawingFile } from '../../core/index.js'
import { CliError, EXIT, arg } from '../command.js'
import type { Command, Invocation, Output } from '../command.js'

async function showRevision(invocation: Invocation, id: string, rev: string): Promise<Output> {
  let doc: DrawingFile
  try {
    doc = await invocation.workspace.readRevision(id, rev)
  } catch (error) {
    if (!(error instanceof WorkspaceError && error.code === 'not-found')) throw error
    throw new CliError(`${error.message}: run basalt-ui-draw history ${id}`, EXIT.notFound)
  }
  if (invocation.flags['raw'] === true) {
    const raw = serialiseDrawing(doc)
    return { plain: raw, json: { id, rev, raw } }
  }
  const outline = outlineDrawing(doc)
  return { plain: outline, json: { id, rev, outline } }
}

/** The file's own bytes, which may not parse: that is when they are needed most. */
async function showRaw({ workspace, root }: Invocation, id: string): Promise<Output> {
  try {
    // Refuses a bad id, an id that leaves the root and a missing drawing before the file is opened.
    await workspace.read(id)
  } catch (error) {
    if (!(error instanceof WorkspaceError && error.code === 'invalid-file')) throw error
  }
  const raw = await readFile(join(root, ...id.split('/')), 'utf8')
  return { plain: raw, json: { id, raw } }
}

const show: Command = {
  name: 'show',
  usage: '<id> [--rev <rev>] [--raw]',
  summary: 'print the outline of a drawing, or its file text',
  args: [1, 1],
  options: { rev: { type: 'string' }, raw: { type: 'boolean' } },
  async run(invocation) {
    const id = arg(invocation, 0)
    const wanted = invocation.flags['rev']
    if (typeof wanted === 'string') return showRevision(invocation, id, wanted)
    if (invocation.flags['raw'] === true) return showRaw(invocation, id)
    const { doc, rev } = await invocation.workspace.read(id)
    const outline = outlineDrawing(doc)
    return { plain: outline, json: { id, rev, outline } }
  },
}

const history: Command = {
  name: 'history',
  usage: '<id>',
  summary: 'list revisions, newest first: rev, time, bytes',
  args: [1, 1],
  async run(invocation) {
    const revisions = await invocation.workspace.history(arg(invocation, 0))
    return {
      plain: revisions.map((entry) => `${entry.rev} ${entry.at} ${entry.size}`).join('\n'),
      json: revisions,
    }
  },
}

interface Found {
  /** The element as the outline names it: a label is its container. */
  element: string
  snippet: string
}

/**
 * The element of a drawing that matches the most words of the query, matched as the drawing search matches
 * them. `null` when only the drawing's name matched.
 */
function findElement(doc: DrawingFile, words: string[]): Found | null {
  const index = createSearchIndex()
  const live = doc.elements.filter((element) => !element.isDeleted)
  live.forEach((element, position) => {
    index.add(`${position}.excalidraw`, { ...doc, elements: [element] })
  })
  const matches = new Map<number, { words: number; score: number; snippet: string }>()
  for (const word of words) {
    for (const hit of index.search(word, { limit: live.length })) {
      if (!hit.match.includes('text')) continue
      const position = Number.parseInt(hit.id, 10)
      const match = matches.get(position) ?? { words: 0, score: 0, snippet: hit.snippet }
      match.words += 1
      match.score += hit.score
      matches.set(position, match)
    }
  }
  const [best] = [...matches].toSorted(
    ([a, first], [b, second]) => second.words - first.words || second.score - first.score || a - b,
  )
  if (best === undefined) return null
  const [position, { snippet }] = best
  const element = live[position]
  if (element === undefined) return null
  const container = element['containerId']
  return { element: typeof container === 'string' ? container : element.id, snippet }
}

const DEFAULT_LIMIT = 20

function limitOf(flag: string | boolean | undefined): number {
  if (flag === undefined) return DEFAULT_LIMIT
  const limit = Number(flag)
  if (!Number.isInteger(limit) || limit < 1) {
    throw new CliError('--limit takes a whole number from 1: run basalt-ui-draw --help', EXIT.usage)
  }
  return limit
}

const search: Command = {
  name: 'search',
  usage: '<words...> [--limit n]',
  summary: 'find drawings by name and text: id, element, text',
  args: [1, Number.POSITIVE_INFINITY],
  options: { limit: { type: 'string' } },
  async run({ workspace, args, flags }) {
    const limit = limitOf(flags['limit'])
    const hits = await searchWorkspace(workspace, args.join(' '), { limit })
    const words = args.join(' ').split(/\s+/).filter(Boolean)
    const rows: { id: string; element: string | null; snippet: string }[] = []
    for (const hit of hits) {
      const { doc } = await workspace.read(hit.id)
      const found = findElement(doc, words)
      rows.push({
        id: hit.id,
        element: found?.element ?? null,
        snippet: found?.snippet ?? hit.snippet,
      })
    }
    return {
      plain: rows.map((row) => `${row.id} ${row.element ?? '-'} ${row.snippet}`).join('\n'),
      json: rows,
    }
  },
}

export const readCommands: Command[] = [show, history, search]
