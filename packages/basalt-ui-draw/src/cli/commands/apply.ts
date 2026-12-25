// Changes a drawing with a patch: a JSON array of the core operations, all or nothing, saved against the
// revision it was read at.

import { applyOps, outlineDrawing } from '../../core/index.js'
import type { DrawingFile, DrawingOp, OpError } from '../../core/index.js'
import { CliError, EXIT, arg, readInput, saveDrawing } from '../command.js'
import type { Command } from '../command.js'

function invalid(message: string): CliError {
  return new CliError(`${message}: run basalt-ui-draw apply --help`, EXIT.usage)
}

async function readPatch(path: string | undefined): Promise<DrawingOp[]> {
  if (path === undefined && process.stdin.isTTY) {
    throw invalid('apply needs a patch file, or a patch on stdin')
  }
  const text = await readInput(path ?? '-')
  let patch: unknown
  try {
    patch = JSON.parse(text)
  } catch (error) {
    throw invalid(`the patch is not JSON, ${(error as Error).message}`)
  }
  if (!Array.isArray(patch)) throw invalid('the patch is not a JSON array of operations')
  // applyOps checks every operation before it applies any.
  return patch as DrawingOp[]
}

/** A malformed operation is a usage error; only one that names a missing element is a failure. */
function refusal(errors: OpError[], id: string): CliError {
  const malformed = errors.find((error) => error.index >= 0 && error.missing !== true)
  if (malformed !== undefined) {
    return invalid(`operation ${malformed.index}: ${malformed.message}`)
  }
  const [first] = errors
  const where = first === undefined || first.index < 0 ? '' : `operation ${first.index}: `
  return new CliError(`${where}${first?.message}: run basalt-ui-draw show ${id}`)
}

interface Changed {
  added: string[]
  updated: string[]
  deleted: string[]
}

function sortChanged(before: DrawingFile, after: DrawingFile, changed: string[]): Changed {
  const was = new Map(before.elements.map((element) => [element.id, element.isDeleted]))
  const gone = new Set(after.elements.filter((element) => element.isDeleted).map(({ id }) => id))
  const result: Changed = { added: [], updated: [], deleted: [] }
  for (const id of changed) {
    if (gone.has(id) && was.get(id) !== true) result.deleted.push(id)
    else if (was.has(id)) result.updated.push(id)
    else result.added.push(id)
  }
  return result
}

/** The outline lines only one side has: `- ` the old ones, then `+ ` the new ones, each in outline order. */
function outlineDiff(before: DrawingFile, after: DrawingFile): string[] {
  const old = outlineDrawing(before).trimEnd().split('\n')
  const next = outlineDrawing(after).trimEnd().split('\n')
  const inOld = new Set(old)
  const inNext = new Set(next)
  return [
    ...old.filter((line) => !inNext.has(line)).map((line) => `- ${line}`),
    ...next.filter((line) => !inOld.has(line)).map((line) => `+ ${line}`),
  ]
}

/** `updated <id>` for a change no outline line shows, such as a style; a bound label shows on its container. */
function unshown(after: DrawingFile, updated: string[], diff: string[]): string[] {
  const elements = new Map(after.elements.map((element) => [element.id, element]))
  return updated
    .filter((id) => {
      const element = elements.get(id)
      if (element === undefined) return false
      if (element.type === 'text' && typeof element['containerId'] === 'string') return false
      return !diff.some((line) => line.slice(2).startsWith(`${id} ${element.type} `))
    })
    .map((id) => `updated ${id}`)
}

const apply: Command = {
  name: 'apply',
  usage: '<id> [<patch-file>|-] [--dry-run]',
  summary: 'change a drawing with a JSON patch of operations',
  args: [1, 2],
  options: { 'dry-run': { type: 'boolean' } },
  async run(invocation) {
    const id = arg(invocation, 0)
    const patch = await readPatch(invocation.args[1])
    const { doc, rev } = await invocation.workspace.read(id)
    const result = applyOps(doc, patch)
    if (!result.ok) throw refusal(result.errors, id)
    const changed = sortChanged(doc, result.doc, result.changed)

    if (invocation.flags['dry-run'] === true) {
      const diff = outlineDiff(doc, result.doc)
      const plain = [...diff, ...unshown(result.doc, changed.updated, diff)].join('\n')
      return { plain, json: { rev, ...changed, diff } }
    }

    // A patch that changes nothing writes nothing.
    const saved =
      result.changed.length === 0
        ? rev
        : await saveDrawing(invocation.workspace, id, result.doc, rev)
    const plain = [
      ...changed.added.map((element) => `added ${element}`),
      ...changed.updated.map((element) => `updated ${element}`),
      ...changed.deleted.map((element) => `deleted ${element}`),
    ].join('\n')
    return { plain, json: { rev: saved, ...changed } }
  },
}

export const applyCommands: Command[] = [apply]
