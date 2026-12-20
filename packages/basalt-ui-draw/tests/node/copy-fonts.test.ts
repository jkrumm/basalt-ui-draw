import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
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
    const run = Bun.spawnSync(['bun', SCRIPT, out], { cwd: PACKAGE_DIR })
    expect(run.exitCode).toBe(0)

    const folders = await readdir(join(out, 'fonts'))
    expect(folders).toContain('Virgil')
    expect(folders).not.toContain('Liberation')
    expect(existsSync(join(out, 'fonts', 'Liberation'))).toBe(false)
  })
})
