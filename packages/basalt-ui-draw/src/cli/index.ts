#!/usr/bin/env node
// The `basalt-ui-draw` bin: finds the command, checks its flags, opens the folder and prints one result or one
// line of error. Exit 0 ok, 1 other failure, 2 usage, 3 auth, 4 not found, 7 network.

import { stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { WorkspaceError } from '../core/index.js'
import { createFsWorkspace } from '../node/index.js'
import { CliError, EXIT } from './command.js'
import type { Command, Options, Output } from './command.js'
import { COMMANDS } from './commands/registry.js'

const GLOBAL_OPTIONS: Options = {
  root: { type: 'string' },
  format: { type: 'string' },
  help: { type: 'boolean' },
}

function usage(message: string): CliError {
  return new CliError(`${message}: run basalt-ui-draw --help`, EXIT.usage)
}

function help(): string {
  const lines = COMMANDS.map((command) => [`${command.name} ${command.usage}`, command.summary])
  // A long usage runs over instead of pushing every summary out with it.
  const width = Math.min(44, Math.max(...lines.map(([call]) => call?.length ?? 0)))
  return [
    'basalt-ui-draw <command>: a folder of .excalidraw drawings',
    ...lines.map(([call, summary]) => `  ${call?.padEnd(width)}  ${summary}`),
    'Flags: --root <dir> (else $BASALT_UI_DRAW_ROOT, else .), --format plain|json, --help',
  ].join('\n')
}

interface Parsed {
  command: Command | null
  args: string[]
  flags: Record<string, string | boolean | undefined>
}

/** Refuses the first word that is not known, before anything is opened. */
function parse(argv: string[]): Parsed {
  const known: Options = Object.assign({}, GLOBAL_OPTIONS, ...COMMANDS.map((c) => c.options))
  const { tokens } = parseArgs({
    args: argv,
    options: known,
    strict: false,
    allowPositionals: true,
    tokens: true,
  })

  let command: Command | null = null
  const args: string[] = []
  const flags: Parsed['flags'] = {}
  const used: { name: string; rawName: string }[] = []
  for (const token of tokens) {
    if (token.kind === 'positional') {
      if (command !== null) args.push(token.value)
      else {
        command = COMMANDS.find((entry) => entry.name === token.value) ?? null
        if (command === null) throw usage(`unknown command ${token.value}`)
      }
    } else if (token.kind === 'option') {
      const option = Object.hasOwn(known, token.name) ? known[token.name] : undefined
      if (option === undefined) throw usage(`unknown flag ${token.rawName}`)
      if (option.type === 'boolean') {
        if (token.value !== undefined) throw usage(`${token.rawName} takes no value`)
        flags[token.name] = true
      } else {
        const { value } = token
        // Without `=`, a following flag is not the value; `-` (stdin) is.
        if (value === undefined || (!token.inlineValue && /^-./.test(value))) {
          throw usage(`${token.rawName} needs a value`)
        }
        flags[token.name] = value
      }
      used.push(token)
    }
  }
  for (const { name, rawName } of used) {
    if (Object.hasOwn(GLOBAL_OPTIONS, name)) continue
    if (!Object.hasOwn(command?.options ?? {}, name)) throw usage(`unknown flag ${rawName}`)
  }
  return { command, args, flags }
}

async function rootOf(flag: string | boolean | undefined): Promise<string> {
  const given = typeof flag === 'string' ? flag : process.env['BASALT_UI_DRAW_ROOT']
  const root = resolve(given || '.')
  // The Workspace creates a missing root; a mistyped --root must not.
  const info = await stat(root).catch(() => null)
  if (info === null || !info.isDirectory()) {
    throw new CliError(`no folder ${root}: run mkdir -p ${root}`, EXIT.notFound)
  }
  return root
}

function print(text: string): void {
  if (text !== '') process.stdout.write(text.endsWith('\n') ? text : `${text}\n`)
}

function printOutput(output: Output, format: string): void {
  print(format === 'json' ? JSON.stringify(output.json, null, 2) : output.plain)
  for (const warning of output.warnings ?? []) process.stderr.write(`warning: ${warning}\n`)
}

/** The error as one line with its exit code; `command` says where a "not found" points. */
function failure(error: unknown, command: Command | null): CliError {
  if (error instanceof CliError) return error
  const message = error instanceof Error ? error.message : String(error)
  if (!(error instanceof WorkspaceError))
    return new CliError(`${message}: run basalt-ui-draw --help`)
  switch (error.code) {
    case 'not-found':
      return new CliError(
        `${message}: run basalt-ui-draw ${command?.notFound ?? 'ls'}`,
        EXIT.notFound,
      )
    case 'invalid-id':
      return usage(message)
    case 'exists':
      return new CliError(`${message}: run basalt-ui-draw ls`)
    case 'invalid-file': {
      // `<id> does not parse`, or `the snapshot|commit <rev> of <id> does not parse` for a stored revision.
      const subject = message.replace(/ does not parse$/, '')
      const id = subject.replace(/^the (?:snapshot|commit) \S+ of /, '')
      const next = id === subject ? `show ${id} --raw` : `history ${id}`
      return new CliError(`${message}: run basalt-ui-draw ${next}`)
    }
    default:
      return new CliError(`${message}: run basalt-ui-draw --help`)
  }
}

async function main(argv: string[]): Promise<number> {
  let command: Command | null = null
  try {
    const parsed = parse(argv)
    command = parsed.command
    const { args, flags } = parsed
    if (flags['help'] === true) {
      print(
        command === null
          ? help()
          : `basalt-ui-draw ${command.name} ${command.usage}\n${command.summary}`,
      )
      return EXIT.ok
    }
    if (command === null) throw usage('no command')
    const format = flags['format'] ?? 'plain'
    if (format !== 'plain' && format !== 'json') throw usage(`unknown format ${format}`)
    const [fewest, most] = command.args
    if (args.length < fewest) throw usage(`${command.name} needs ${command.usage}`)
    if (args.length > most) throw usage(`${command.name} does not take ${args[most]}`)

    const root = command.folderless === true ? resolve('.') : await rootOf(flags['root'])
    const workspace = createFsWorkspace({ root })
    try {
      const output = await command.run({ root, workspace, args, flags })
      printOutput(output, format)
      return output.exit ?? EXIT.ok
    } finally {
      workspace.close()
    }
  } catch (error) {
    const { message, exit } = failure(error, command)
    process.stderr.write(`${message.replace(/\s*[\r\n]+\s*/g, ' ')}\n`)
    return exit
  }
}

// A reader that stops early, such as `head`, is not a failure.
process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code !== 'EPIPE') throw error
})

process.exitCode = await main(process.argv.slice(2))
