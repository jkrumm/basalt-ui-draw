// The agent skill the package ships: print it, or place it in a project's skill folder.

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { CliError, EXIT } from '../command.js'
import type { Command } from '../command.js'

// Holds under src/ and under dist/, because dist mirrors src.
const SKILL = new URL('../../../skill/SKILL.md', import.meta.url)

/** The line that says a file is this command's to overwrite. */
const MARKER = '<!-- basalt-ui-draw:managed -->'

const DEFAULT_DIR = '.claude/skills'

async function readExisting(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ENOENT') return null
    throw error
  }
}

const skill: Command = {
  name: 'skill',
  usage: '[--install [--dir <skills-dir>] [--force]]',
  summary: 'print the agent skill, or place it in a project',
  args: [0, 0],
  folderless: true,
  options: { install: { type: 'boolean' }, dir: { type: 'string' }, force: { type: 'boolean' } },
  async run({ flags }) {
    const text = await readFile(SKILL, 'utf8')
    if (flags['install'] !== true) {
      if (flags['dir'] !== undefined || flags['force'] !== undefined) {
        throw new CliError(
          '--dir and --force need --install: run basalt-ui-draw skill --help',
          EXIT.usage,
        )
      }
      return { plain: text, json: { text } }
    }
    const dir = typeof flags['dir'] === 'string' ? flags['dir'] : DEFAULT_DIR
    const path = resolve(dir, 'basalt-ui-draw', 'SKILL.md')
    const existing = await readExisting(path)
    if (existing !== null && flags['force'] !== true && !existing.split(/\r?\n/).includes(MARKER)) {
      throw new CliError(
        `${path} is not managed by basalt-ui-draw: run basalt-ui-draw skill --install --force to overwrite it`,
      )
    }
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, text)
    return { plain: path, json: { path } }
  },
}

export const skillCommands: Command[] = [skill]
