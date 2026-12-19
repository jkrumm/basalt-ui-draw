// Brings a drawing from outside the folder into it: a `.excalidraw` file, or an Obsidian `.excalidraw.md`.
// Import only: what is saved is always a `.excalidraw` file.

import { basename } from 'node:path'
import { importObsidianMarkdown, parseDrawing } from '../../core/index.js'
import { CliError, EXIT, arg, readInput, saveDrawing } from '../command.js'
import type { Command } from '../command.js'

const EXTENSION_RE = /(\.excalidraw)?\.md$|\.excalidraw$|\.json$/i

const importDrawing: Command = {
  name: 'import',
  usage: '<file> [<id>]',
  summary: 'copy in a .excalidraw or .excalidraw.md file',
  args: [1, 2],
  async run(invocation) {
    const file = arg(invocation, 0)
    if (file === '-') {
      throw new CliError(
        'import takes a file, not -: run basalt-ui-draw new <id> --from -',
        EXIT.usage,
      )
    }
    const id = invocation.args[1] ?? `${basename(file).replace(EXTENSION_RE, '')}.excalidraw`
    const text = await readInput(file)
    const parsed = file.toLowerCase().endsWith('.md')
      ? importObsidianMarkdown(text)
      : { warnings: [], ...parseDrawing(text) }
    if (!parsed.ok) {
      const [first] = parsed.problems
      const where = first?.path ? `${first.path}: ` : ''
      throw new CliError(
        `cannot import ${file}, ${where}${first?.message}: fix it and run basalt-ui-draw import ${file}`,
      )
    }
    const rev = await saveDrawing(invocation.workspace, id, parsed.doc, null)
    const { warnings } = parsed
    return { plain: `imported ${id}`, json: { id, rev, warnings }, warnings }
  },
}

export const importCommands: Command[] = [importDrawing]
