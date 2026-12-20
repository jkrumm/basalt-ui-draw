import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PACKAGE_DIR = fileURLToPath(new URL('../..', import.meta.url))
const SCRIPT = join(PACKAGE_DIR, 'scripts', 'copy-fonts.mjs')

const temporary: string[] = []

afterEach(async () => {
  for (const path of temporary.splice(0)) await rm(path, { recursive: true, force: true })
})

describe('copy-fonts', () => {
  test('copies the editor fonts but never the GPL-era Liberation Sans', async () => {
    const out = await mkdtemp(join(tmpdir(), 'draw-fonts-'))
    temporary.push(out)
    await mkdir(join(out, 'fonts', 'Liberation'), { recursive: true })
    await writeFile(join(out, 'fonts', 'Liberation', 'LiberationSans-Regular.woff2'), 'stale 1.05')
    const run = Bun.spawnSync(['bun', SCRIPT, out], { cwd: PACKAGE_DIR })
    expect(run.exitCode).toBe(0)

    const folders = await readdir(join(out, 'fonts'))
    expect(folders).toContain('Virgil')
    expect(folders).not.toContain('Liberation')
    expect(existsSync(join(out, 'fonts', 'Liberation'))).toBe(false)
  })
})
