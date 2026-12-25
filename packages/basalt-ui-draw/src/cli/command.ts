// What every command file shares: the shape of a command, the exit codes, the one-line error and the save rule.

import { readFile } from 'node:fs/promises'
import type { DrawingFile, DrawingId, Rev, Workspace } from '../core/index.js'

export const EXIT = { ok: 0, failure: 1, usage: 2, auth: 3, notFound: 4, network: 7 } as const

export type ExitCode = (typeof EXIT)[keyof typeof EXIT]

/** `message` is the one stderr line, so it ends with the next command to run, or for a hosted error with the page. */
export class CliError extends Error {
  override readonly name = 'CliError'
  readonly exit: ExitCode

  constructor(message: string, exit: ExitCode = EXIT.failure) {
    super(message)
    this.exit = exit
  }
}

export type Options = Record<string, { type: 'string' | 'boolean' }>

export interface Invocation {
  /** Absolute path of the folder of drawings. */
  root: string
  workspace: Workspace
  /** The positionals after the command's name, as many as `args` allows. */
  args: string[]
  flags: Record<string, string | boolean | undefined>
}

export interface Output {
  /** Printed by `--format plain`. */
  plain: string
  /** Printed by `--format json`. */
  json: unknown
  /** Lines for stderr beside a result that succeeded. */
  warnings?: string[]
  /** `ok` by default; a result can be printed and still fail, as findings do. */
  exit?: ExitCode
}

export interface Command {
  name: string
  /** The words and flags after the name, as help shows them. */
  usage: string
  summary: string
  /** Fewest and most positionals. */
  args: [number, number]
  options?: Options
  /** Set when the command reads no drawings, so a missing folder of drawings does not stop it. */
  folderless?: boolean
  /** The command that a "not found" error points at; `ls` by default. */
  notFound?: string
  run(invocation: Invocation): Promise<Output>
}

/** The positional at `index`; `args` of the command guarantees it is there. */
export function arg(invocation: Invocation, index: number): string {
  return invocation.args[index] ?? ''
}

/** Every write of the CLI: a save against the revision it started from, `null` to create. */
export async function saveDrawing(
  workspace: Workspace,
  id: DrawingId,
  doc: DrawingFile,
  baseRev: Rev | null,
): Promise<Rev> {
  const result = await workspace.save(id, doc, baseRev)
  if (!result.ok) {
    // A create that conflicts never read anything: trying again would fail for ever.
    if (baseRev === null) {
      throw new CliError(`${id} already exists: run basalt-ui-draw show ${id}`)
    }
    throw new CliError(`changed since read: run basalt-ui-draw show ${id} and try again`)
  }
  return result.rev
}

/** The text of a file named on the command line, relative to the current directory; `-` is stdin. */
export async function readInput(path: string): Promise<string> {
  if (path === '-') {
    const chunks: string[] = []
    process.stdin.setEncoding('utf8')
    for await (const chunk of process.stdin) chunks.push(String(chunk))
    return chunks.join('')
  }
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if ((error as { code?: unknown }).code !== 'ENOENT') throw error
    throw new CliError(`no file ${path}: run basalt-ui-draw --help`, EXIT.notFound)
  }
}
