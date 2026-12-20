import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Browser, Page } from 'playwright-core'
import { launchChrome } from './chrome.js'

// fixtures/canvas-host in headless Chrome: a drawing with 3 rectangles beside its history. A restore must show on
// the canvas that is open, also when that canvas holds a deletion of its own.

const PACKAGE_DIR = resolve(import.meta.dir, '../..')
const FIXTURE = join(PACKAGE_DIR, 'fixtures/canvas-host')

let outDir: string
let origin: string
let server: ReturnType<typeof Bun.serve>
let browser: Browser

async function run(cmd: string[], cwd: string): Promise<void> {
  const proc = Bun.spawn(cmd, { cwd, stdout: 'pipe', stderr: 'pipe' })
  const [code, out, err] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ])
  if (code !== 0) throw new Error(`${cmd.join(' ')} failed (${code})\n${out}\n${err}`)
}

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), 'history-host-'))
  await run(
    [
      'bun',
      join(PACKAGE_DIR, 'node_modules/vite/bin/vite.js'),
      'build',
      '--outDir',
      outDir,
      '--emptyOutDir',
      // The files of this folder build the same fixtures at once, each into its own folder.
      '--bypass-lock',
    ],
    FIXTURE,
  )
  await run(
    ['bun', join(PACKAGE_DIR, 'scripts/copy-fonts.mjs'), join(outDir, 'draw-assets')],
    PACKAGE_DIR,
  )
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname
      const file = Bun.file(join(outDir, path === '/' ? 'index.html' : path))
      return (await file.exists()) ? new Response(file) : new Response('not found', { status: 404 })
    },
  })
  origin = `http://localhost:${server.port}`
  browser = await launchChrome()
}, 180_000)

afterAll(async () => {
  await browser?.close()
  await server?.stop(true)
  if (outDir) rmSync(outDir, { recursive: true, force: true })
}, 30_000)

const api = 'window.canvasApi'
/** The elements the canvas shows: deleted ones are left out. */
const shows = (page: Page, count: number) =>
  page.waitForFunction(`${api}.getSceneElements().length === ${count}`, null, { timeout: 15_000 })
const stored = (page: Page, count: number) =>
  page.waitForFunction(`window.storedIds().then((ids) => ids.length === ${count})`, null, {
    timeout: 15_000,
  })

async function open(): Promise<{ page: Page; errors: string[] }> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(`${origin}/?history`)
  await page.waitForFunction(`${api} && ${api}.getAppState().isLoading === false`, null, {
    timeout: 60_000,
  })
  await shows(page, 3)
  return { page, errors }
}

/** Picks the revision at `row` (0 is the current one) and restores it through the confirm dialog. */
async function restore(page: Page, row: number): Promise<void> {
  const rows = page.getByRole('list', { name: 'Revisions' }).getByRole('button')
  await rows.nth(row).click()
  await page.locator('[data-slot="revision-list"] > button').click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Restore' }).click()
}

describe('the history of an open drawing', () => {
  test('restoring the revision with 1 rectangle leaves 1 visible on the canvas', async () => {
    const { page, errors } = await open()

    await page.getByRole('list', { name: 'Revisions' }).getByRole('button').nth(1).click()
    await page.getByText('+2 added, ~0 changed, -0 removed').waitFor()
    const picture = page.getByRole('img', { name: 'The drawing at this revision' })
    await picture.waitFor()
    const size = await picture.evaluate((img) => {
      const { naturalWidth, naturalHeight } = img as HTMLImageElement
      return Math.max(naturalWidth, naturalHeight)
    })
    expect(size).toBeGreaterThan(0)
    expect(size).toBeLessThanOrEqual(480)

    await restore(page, 1)

    await shows(page, 1)
    await stored(page, 1)
    expect(errors).toEqual([])
    await page.close()
  }, 90_000)

  test('a rectangle deleted on the open canvas comes back with a restore', async () => {
    const { page, errors } = await open()
    // a deletion the canvas saves, with a version far above the one a restore gives the element
    await page.evaluate(`(() => {
      const elements = ${api}.getSceneElementsIncludingDeleted().map((element) =>
        element.id === 'b'
          ? { ...element, isDeleted: true, version: element.version + 5, versionNonce: 1 }
          : element,
      )
      ${api}.updateScene({ elements })
    })()`)
    await stored(page, 2)
    await shows(page, 2)

    // the panel lists the save of the deletion, so row 1 is the revision with 3
    await page.getByRole('list', { name: 'Revisions' }).getByRole('button').nth(2).waitFor()
    await restore(page, 1)

    await shows(page, 3)
    await stored(page, 3)
    expect(errors).toEqual([])
    await page.close()
  }, 90_000)
})
