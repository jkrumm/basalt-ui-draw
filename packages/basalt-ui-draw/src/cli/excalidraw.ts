// Runs the official `@excalidraw/cli` (an optional peer, taken from node_modules, never a global) on temp files.
// `check` and `mermaid` are its commands; both work offline without an account (docs/spikes/render.md, R2).

import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CliError } from './command.js'

export const NO_BROWSER =
  'a Chrome, Edge or Firefox is needed: install one or set EXCALIDRAW_BROWSER_PATH'

const TIMEOUT = 120_000
/** The CLI's own deadline for browser start and render: its 30 s default is too short for a cold start on a busy host. */
const BROWSER_TIMEOUT = 90_000

/**
 * The CLI started with the optional peers of `render`, `check` and `mermaid`, which `bunx` does not install
 * and cannot be given (it takes one package). The versions are the ones the package is tested with.
 */
export const ENGINE_COMMAND =
  'npx -y -p basalt-ui-draw -p @excalidraw/cli@1.4.0 -p playwright-core@1.66.0 -p @excalidraw/excalidraw@0.18.0-0d9da45 basalt-ui-draw'

async function binPath(retry: string): Promise<string> {
  try {
    const manifest = fileURLToPath(import.meta.resolve('@excalidraw/cli/package.json'))
    const { bin } = JSON.parse(await readFile(manifest, 'utf8')) as { bin: { excalidraw: string } }
    return join(dirname(manifest), bin.excalidraw)
  } catch {
    throw new CliError(`@excalidraw/cli is not installed: run ${ENGINE_COMMAND} ${retry}`)
  }
}

export interface Ran {
  exit: number
  stdout: string
  stderr: string
}

/** `retry` is this CLI's verb and arguments, for the message when `@excalidraw/cli` is not there. */
export async function runExcalidraw(args: string[], retry: string): Promise<Ran> {
  const bin = await binPath(retry)
  // The CLI needs Node 22: under another runtime the `node` on the path runs it.
  const node = process.versions['bun'] === undefined ? process.execPath : 'node'
  const env = { ...process.env, EXCALIDRAW_NO_UPDATE_NOTIFIER: '1' }
  return new Promise((done, fail) => {
    execFile(
      node,
      [bin, ...args, '--timeout', String(BROWSER_TIMEOUT)],
      { env, timeout: TIMEOUT, maxBuffer: 32 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error === null) return done({ exit: 0, stdout, stderr })
        if (typeof error.code === 'number') return done({ exit: error.code, stdout, stderr })
        const why =
          error.code === 'ENOENT'
            ? 'Node 22 or later is needed'
            : 'the Excalidraw CLI did not finish'
        fail(new CliError(`${why}: run basalt-ui-draw --help`))
      },
    )
  })
}

/** The one line that says why the CLI failed; the caller adds the next command. */
export function reasonOf({ stderr, exit }: Ran): string {
  if (/browser found|Browser executable not found/.test(stderr)) return NO_BROWSER
  const line = stderr
    .split('\n')
    .map((text) => text.trim())
    .find((text) => text !== '' && !text.startsWith('warning'))
  return line?.replace(/\.$/, '') ?? `the Excalidraw CLI exited ${exit}`
}

export async function withTempDir<T>(work: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'basalt-ui-draw-'))
  try {
    return await work(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
