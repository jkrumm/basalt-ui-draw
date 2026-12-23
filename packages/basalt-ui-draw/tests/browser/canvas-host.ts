import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'

const PACKAGE_DIR = resolve(import.meta.dir, '../..')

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

async function run(cmd: string[], cwd: string): Promise<void> {
  const proc = Bun.spawn(cmd, { cwd, stdout: 'pipe', stderr: 'pipe' })
  const [code, out, err] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ])
  if (code !== 0) throw new Error(`${cmd.join(' ')} failed (${code})\n${out}\n${err}`)
}
