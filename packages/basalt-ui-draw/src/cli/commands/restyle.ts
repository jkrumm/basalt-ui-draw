// Gives an existing drawing the clean look (or the hand-drawn one): the same action the editor's main menu offers.

import { restyle } from '../../core/index.js'
import type { Look } from '../../core/index.js'
import { CliError, EXIT, arg, saveDrawing } from '../command.js'
import type { Command } from '../command.js'

function invalid(message: string): CliError {
  return new CliError(`${message}: run basalt-ui-draw restyle --help`, EXIT.usage)
}

function lookOf(flag: string | boolean | undefined): Look {
  if (flag === 'clean' || flag === 'hand-drawn') return flag
  throw invalid('restyle needs --look clean or --look hand-drawn')
}

const restyleCommand: Command = {
  name: 'restyle',
  usage: '<id> --look clean|hand-drawn [--dry-run]',
  summary: 'give a drawing the clean or the hand-drawn look',
  args: [1, 1],
  options: { look: { type: 'string' }, 'dry-run': { type: 'boolean' } },
  async run(invocation) {
    const id = arg(invocation, 0)
    const look = lookOf(invocation.flags['look'])
    const dryRun = invocation.flags['dry-run'] === true
    const { doc, rev } = await invocation.workspace.read(id)
    const result = restyle(doc, look)
    const counts = {
      touched: result.touched.length,
      remeasured: result.remeasured.length,
      grown: result.grown.length,
    }
    const plain = [
      `elements touched: ${counts.touched}`,
      `texts re-measured: ${counts.remeasured}`,
      `containers grown: ${counts.grown}`,
    ].join('\n')
    if (dryRun) return { plain, json: { rev, look, dryRun, ...counts } }

    // A drawing that already has the look writes nothing; a save keeps the revision it replaces in the history.
    const saved =
      counts.touched === 0 ? rev : await saveDrawing(invocation.workspace, id, result.doc, rev)
    return { plain, json: { rev: saved, look, dryRun, ...counts } }
  },
}

export const restyleCommands: Command[] = [restyleCommand]
