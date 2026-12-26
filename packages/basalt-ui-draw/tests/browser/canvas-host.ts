import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import type { Browser } from 'playwright-core'
import { launchChrome } from './chrome.js'

const PACKAGE_DIR = resolve(import.meta.dir, '../..')

export interface CanvasElement {
  id: string
  type: string
  isDeleted: boolean
  strokeColor: string
  roughness: number
  strokeWidth: number
  version: number
  versionNonce: number
}

/** What fixtures/canvas-host puts on the window: one declaration for every file that reads it. */
interface CanvasApi {
  getSceneElements(): CanvasElement[]
  getAppState(): {
    activeTool: { type: string }
    isLoading: boolean
    gridModeEnabled: boolean
    gridSize: number
    objectsSnapModeEnabled: boolean
  }
  updateScene(scene: unknown): void
}
declare global {
  interface Window {
    canvasApi: CanvasApi
    hostItemRan?: boolean
  }
}

export interface Host {
  /** The folder the build wrote and the server serves. */
  outDir: string
  origin: string
  browser: Browser
  close(): Promise<void>
}

/**
 * Has `build` write a host app into a fresh folder, serves that folder and starts the headless shell. Each file calls it
 * for a build of its own, so a file runs alone and never on a stale build.
 */
export async function serveHost(build: (outDir: string) => Promise<void>): Promise<Host> {
  const outDir = mkdtempSync(join(tmpdir(), 'draw-host-'))
  let server: ReturnType<typeof Bun.serve> | undefined
  let browser: Browser | undefined
  const close = async (): Promise<void> => {
    await browser?.close()
    await server?.stop(true)
    rmSync(outDir, { recursive: true, force: true })
  }
  try {
    await build(outDir)
    server = Bun.serve({
      port: 0,
      async fetch(req) {
        const path = new URL(req.url).pathname
        const file = Bun.file(join(outDir, path === '/' ? 'index.html' : path))
        return (await file.exists())
          ? new Response(file)
          : new Response('not found', { status: 404 })
      },
    })
    browser = await launchChrome()
    return { outDir, origin: `http://localhost:${server.port}`, browser, close }
  } catch (error) {
    await close()
    throw error
  }
}

/**
 * Builds fixtures/canvas-host with its fonts into `outDir`. Vite runs on a copy under node_modules: basalt() writes
 * .basalt/sources.css at the Vite root, and a step host returns no file, so a run that wrote one in the worktree is
 * thrown away. The copy is as deep below the package as the fixture, so its relative imports hold.
 */
export async function buildCanvasHost(outDir: string): Promise<void> {
  const root = mkdtempSync(join(PACKAGE_DIR, 'node_modules/.canvas-host-'))
  try {
    cpSync(join(PACKAGE_DIR, 'fixtures/canvas-host'), root, {
      recursive: true,
      filter: (source) => basename(source) !== '.basalt',
    })
    const vite = join(PACKAGE_DIR, 'node_modules/vite/bin/vite.js')
    // The files of this folder build at once, each from its own copy into its own folder.
    await run(['bun', vite, 'build', '--outDir', outDir, '--emptyOutDir', '--bypass-lock'], root)
    const fonts = join(PACKAGE_DIR, 'scripts/copy-fonts.mjs')
    await run(['bun', fonts, join(outDir, 'draw-assets')], PACKAGE_DIR)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

/** Runs a build command and throws its output when it fails. */
export async function run(cmd: string[], cwd: string): Promise<void> {
  const proc = Bun.spawn(cmd, { cwd, stdout: 'pipe', stderr: 'pipe' })
  const [code, out, err] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ])
  if (code !== 0) throw new Error(`${cmd.join(' ')} failed (${code})\n${out}\n${err}`)
}
