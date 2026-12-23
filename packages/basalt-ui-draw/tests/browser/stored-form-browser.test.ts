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

/** The label's x once it has settled. A web font that loads late is measured again and the label moves with its
 * new width, so the fonts are awaited first and the x must hold for three reads in a row. */
async function settledLabelX(page: Page): Promise<number> {
  await page.evaluate('document.fonts.ready.then(() => true)')
  const read = async (): Promise<number> =>
    (await page.evaluate(`${api}.getSceneElements().find((e) => e.id === 'label').x`)) as number
  let last = await read()
  let stable = 0
  for (let reads = 0; reads < 40 && stable < 3; reads++) {
    await page.waitForTimeout(100)
    const now = await read()
    stable = now === last ? stable + 1 : 0
    last = now
  }
  return last
}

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

    // a box and its bound label, the key held for a repeat: still one step
    await page.evaluate(`${api}.updateScene({ appState: { selectedElementIds: { box: true } } })`)
    const before = await settledLabelX(page)
    await page.keyboard.down('ArrowRight')
    await page.keyboard.down('ArrowRight')
    await page.keyboard.up('ArrowRight')
    await xAt(page, 'box', 202)
    await page.keyboard.press('ControlOrMeta+z')
    await xAt(page, 'box', 200)
    // Undo centres a bound label again with this host's text metrics, so not exactly the stored x
    expect(Math.abs((await settledLabelX(page)) - before)).toBeLessThan(1)
    expect(errors).toEqual([])
    await page.close()
  }, 90_000)
})
