// Runs the CLI's source as a child process against a temp folder, as an agent runs the bin.

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach } from 'bun:test'

export const CLI = resolve(import.meta.dir, '../../src/cli/index.ts')
export const HELLO = resolve(import.meta.dir, 'fixtures/hello.excalidraw')

export interface Result {
  exit: number
  stdout: string
  stderr: string
}

export interface Folder {
  root: string
  /** The CLI with `--root` set to the folder. */
  run(args: string[], options?: { stdin?: string; env?: Record<string, string> }): Result
}

export function cli(
  args: string[],
  options: { stdin?: string; env?: Record<string, string>; cwd?: string } = {},
): Result {
  const child = Bun.spawnSync([process.execPath, CLI, ...args], {
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    env: { ...process.env, BASALT_UI_DRAW_ROOT: '', ...options.env },
    stdin: new TextEncoder().encode(options.stdin ?? ''),
  })
  return {
    exit: child.exitCode ?? -1,
    stdout: child.stdout.toString(),
    stderr: child.stderr.toString(),
  }
}

/** A fresh folder of drawings for each test of the file that calls this. */
export function tempFolder(): Folder {
  const folder: Folder = {
    root: '',
    run: (args, options) => cli(['--root', folder.root, ...args], options),
  }
  beforeEach(() => {
    folder.root = mkdtempSync(join(tmpdir(), 'draw-cli-'))
  })
  afterEach(() => {
    rmSync(folder.root, { recursive: true, force: true })
  })
  return folder
}
