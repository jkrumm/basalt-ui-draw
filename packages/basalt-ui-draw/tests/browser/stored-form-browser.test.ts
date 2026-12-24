import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Browser, Page } from 'playwright-core'
import { buildCanvasHost } from './canvas-host.js'
import { launchChrome } from './chrome.js'

// A drawing the Obsidian plugin wrote, moved with the arrow keys in the real editor: the saved file differs in the
// moved elements alone, and one undo takes the move back.

const fixture = readFileSync(
  resolve(import.meta.dir, '../../fixtures/canvas-host/src/plugin-drawing.json'),
  'utf8',
)

let outDir: string
let origin: string
let server: ReturnType<typeof Bun.serve>
let browser: Browser

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), 'stored-form-host-'))
  await buildCanvasHost(outDir)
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
const xAt = (page: Page, id: string, x: number) =>
  page.waitForFunction(`${api}.getSceneElements().find((e) => e.id === '${id}').x === ${x}`, null, {
    timeout: 15_000,
  })
const stored = async (page: Page): Promise<string> =>
  (await page.evaluate('window.storedText()')) as string
/** Waits for the save that stores `id` at `x`. */
async function storedXAt(page: Page, id: string, x: number): Promise<void> {
  const end = Date.now() + 15_000
  const at = async () =>
    (JSON.parse(await stored(page)) as { elements: { id: string; x: number }[] }).elements.find(
      (element) => element.id === id,
    )?.x
  while ((await at()) !== x) {
    if (Date.now() > end) throw new Error(`${id} was not stored at ${x}`)
    await page.waitForTimeout(100)
  }
}

const labelBox = (page: Page): Promise<unknown> =>
  page.evaluate(
    `(({ x, y, width }) => ({ x, y, width }))(${api}.getSceneElements().find((e) => e.id === 'label'))`,
  )

/** The lines of `after` that differ from `before`, element by element, as `id.key`. */
function changed(before: string, after: string): string[] {
  type Doc = { elements: Record<string, unknown>[] } & Record<string, unknown>
  const a = JSON.parse(before) as Doc
  const b = JSON.parse(after) as Doc
  const out: string[] = []
  const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y)
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (key !== 'elements' && !same(a[key], b[key])) out.push(key)
  }
  for (const [index, element] of b.elements.entries()) {
    const old = a.elements[index] ?? {}
    for (const key of new Set([...Object.keys(old), ...Object.keys(element)])) {
      if (!same(old[key], element[key])) out.push(`${String(element['id'])}.${key}`)
    }
  }
  return out
}

describe('a drawing another writer made', () => {
  test('an arrow-key move saves the moved elements alone and one undo restores them', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(`${origin}/?plugin`)
    await page.waitForFunction(`${api} && ${api}.getAppState().isLoading === false`, null, {
      timeout: 60_000,
    })
    await xAt(page, 'box', 200)

    // one element alone: the free text
    await page.locator('.excalidraw-container').focus()
    await page.evaluate(`${api}.updateScene({ appState: { selectedElementIds: { note: true } } })`)
    await page.keyboard.press('Shift+ArrowRight')
    await xAt(page, 'note', 605)
    await storedXAt(page, 'note', 605)

    const moved = changed(fixture, await stored(page))
    expect(
      moved.filter((path) => !/^note\.(x|version|versionNonce|updated|index)$/.test(path)),
    ).toEqual([])
    expect(moved).toContain('note.x')

    await page.keyboard.press('ControlOrMeta+z')
    await xAt(page, 'note', 600)
    await storedXAt(page, 'note', 600)

    // every element, the key held for a repeat: still one step, and the bound label keeps the place and size
    // another writer gave it, which this editor would not compute
    await page.evaluate(
      `${api}.updateScene({ appState: { selectedElementIds: { box: true, note: true } } })`,
    )
    await page.keyboard.down('Shift')
    await page.keyboard.down('ArrowRight')
    await page.keyboard.down('ArrowRight')
    await page.keyboard.up('ArrowRight')
    await page.keyboard.up('Shift')
    await xAt(page, 'box', 210)
    await storedXAt(page, 'box', 210)
    await page.keyboard.press('ControlOrMeta+z')
    await xAt(page, 'box', 200)
    await storedXAt(page, 'box', 200)
    expect(await labelBox(page)).toEqual({ x: 252.25, y: 237.5, width: 95.5 })
    expect(
      changed(fixture, await stored(page)).filter(
        (path) => !/\.(version|versionNonce|updated|index)$/.test(path),
      ),
    ).toEqual([])

    // redo lays it out again too: it moves with its box
    await page.keyboard.press('ControlOrMeta+Shift+z')
    await storedXAt(page, 'box', 210)
    expect(await labelBox(page)).toEqual({ x: 262.25, y: 237.5, width: 95.5 })
    expect(errors).toEqual([])
    await page.close()
  }, 90_000)
})
