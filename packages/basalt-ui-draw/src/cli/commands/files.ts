// The commands that handle drawings as files: list, create, move, trash and restore.

import { WorkspaceError, parseDrawing } from '../../core/index.js'
import type { DrawingFile, DrawingId, Workspace } from '../../core/index.js'
import { CliError, arg, readInput, saveDrawing } from '../command.js'
import type { Command } from '../command.js'

/** Elements that are not deleted; `null` when the file does not parse. */
async function elementCount(workspace: Workspace, id: DrawingId): Promise<number | null> {
  try {
    const { doc } = await workspace.read(id)
    return doc.elements.filter((element) => !element.isDeleted).length
  } catch (error) {
    if (error instanceof WorkspaceError && error.code === 'invalid-file') return null
    throw error
  }
}

const ls: Command = {
  name: 'ls',
  usage: '[folder] [--trash]',
  summary: 'list drawings: id, last change, elements',
  args: [0, 1],
  options: { trash: { type: 'boolean' } },
  async run({ workspace, args, flags }) {
    const folder = (args[0] ?? '').replace(/\/+$/, '')
    const trash = flags['trash'] === true
    const { drawings } = await workspace.list({ folder, trash })
    const rows: { id: string; updated: string; elements: number | null }[] = []
    for (const entry of drawings) {
      // A trashed drawing cannot be read through the Workspace, so it has no count.
      const elements = trash ? null : await elementCount(workspace, entry.id)
      rows.push({ id: entry.id, updated: entry.updatedAt, elements })
    }
    return {
      plain: rows
        .map((row) => `${row.id} ${row.updated} ${row.elements ?? '-'} elements`)
        .join('\n'),
      json: rows,
    }
  },
}

function emptyDrawing(): DrawingFile {
  return { type: 'excalidraw', version: 2, elements: [], appState: {}, files: {} }
}

const create: Command = {
  name: 'new',
  usage: '<id> [--from <file|->]',
  summary: 'create a drawing, empty or from a file or stdin',
  args: [1, 1],
  options: { from: { type: 'string' } },
  async run(invocation) {
    const name = arg(invocation, 0)
    const id = name.endsWith('.excalidraw') ? name : `${name}.excalidraw`
    const from = invocation.flags['from']
    let doc = emptyDrawing()
    if (typeof from === 'string') {
      const parsed = parseDrawing(await readInput(from))
      if (!parsed.ok) {
        const [first] = parsed.problems
        const where = first?.path ? `${first.path}: ` : ''
        throw new CliError(
          `${from} is not a valid drawing, ${where}${first?.message}: fix it and run basalt-ui-draw new ${id} --from ${from}`,
        )
      }
      doc = parsed.doc
    }
    const rev = await saveDrawing(invocation.workspace, id, doc, null)
    return { plain: `created ${id}`, json: { id, rev } }
  },
}

const mv: Command = {
  name: 'mv',
  usage: '<from> <to>',
  summary: 'move or rename a drawing',
  args: [2, 2],
  async run(invocation) {
    const from = arg(invocation, 0)
    const to = arg(invocation, 1)
    await invocation.workspace.move(from, to)
    return { plain: `moved ${from} to ${to}`, json: { from, to } }
  },
}

const rm: Command = {
  name: 'rm',
  usage: '<id>',
  summary: 'move a drawing to the trash, kept 30 days',
  args: [1, 1],
  async run(invocation) {
    const id = arg(invocation, 0)
    await invocation.workspace.trash(id)
    return {
      plain: `trashed ${id}, kept 30 days: run basalt-ui-draw restore ${id} to bring it back`,
      json: { id },
    }
  },
}

const restore: Command = {
  name: 'restore',
  usage: '<id>',
  summary: 'bring back the newest trashed copy of a drawing',
  args: [1, 1],
  notFound: 'ls --trash',
  async run(invocation) {
    const id = await invocation.workspace.restore(arg(invocation, 0))
    return { plain: `restored ${id}`, json: { id } }
  },
}

export const fileCommands: Command[] = [ls, create, mv, rm, restore]
