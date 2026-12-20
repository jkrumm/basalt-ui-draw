import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Browser, Locator, Page } from 'playwright-core'
import { launchChrome } from './chrome.js'

// fixtures/canvas-host in headless Chrome as a phone (390 by 844, touch, a coarse pointer): a drawing opens to read
// behind an Edit button, the controls are 44 px, a focused field of the editor does not make iOS zoom and a drag on
// the canvas does not scroll the page.

const PACKAGE_DIR = resolve(import.meta.dir, '../..')
const FIXTURE = join(PACKAGE_DIR, 'fixtures/canvas-host')
const FLOOR = 44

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
  outDir = mkdtempSync(join(tmpdir(), 'phone-host-'))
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

interface PhoneApi {
  getAppState(): { isLoading: boolean; scrollX: number; scrollY: number }
}
const api = 'window.canvasApi'

async function openPhone(query: string): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })
  const page = await context.newPage()
  await page.goto(`${origin}/?document${query}`)
  await page.locator('.excalidraw').first().waitFor()
  await page.waitForFunction(`${api} && ${api}.getAppState().isLoading === false`, null, {
    timeout: 30_000,
  })
  await page.waitForLoadState('networkidle')
  return page
}

const close = (page: Page): Promise<void> => page.context().close()

/** Every locator's box, each at least the floor in both directions. */
async function expectFloor(controls: Locator): Promise<void> {
  const all = await controls.all()
  expect(all.length).toBeGreaterThan(0)
  for (const control of all) {
    const box = await control.boundingBox()
    const name = await control.evaluate((el) => el.getAttribute('aria-label') ?? el.outerHTML)
    expect({ name, small: box === null || box.width < FLOOR || box.height < FLOOR }).toEqual({
      name,
      small: false,
    })
  }
}

/** Neither box covers a part of the other. */
async function expectApart(a: Locator, b: Locator): Promise<void> {
  const [one, two] = await Promise.all([a.boundingBox(), b.first().boundingBox()])
  if (one === null || two === null) throw new Error('a control is not drawn')
  const apart =
    one.x + one.width <= two.x ||
    two.x + two.width <= one.x ||
    one.y + one.height <= two.y ||
    two.y + two.height <= one.y
  expect({ one, two, apart }).toEqual({ one, two, apart: true })
}

/** One finger from one point to another. */
async function drag(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  const session = await page.context().newCDPSession(page)
  const touch = (type: string, points: [number, number][]) =>
    session.send('Input.dispatchTouchEvent', {
      type: type as 'touchStart',
      touchPoints: points.map(([x, y]) => ({ x, y })),
    })
  await touch('touchStart', [from])
  for (let step = 1; step <= 8; step++) {
    await touch('touchMove', [
      [from[0] + ((to[0] - from[0]) * step) / 8, from[1] + ((to[1] - from[1]) * step) / 8],
    ])
  }
  await touch('touchEnd', [])
  await session.detach()
}

describe('a drawing on a phone', () => {
  test('opens to read: no toolbar, and an Edit button', async () => {
    const page = await openPhone('&chrome')
    await page.getByRole('button', { name: 'Edit' }).waitFor()
    expect(await page.locator('.App-toolbar').count()).toBe(0)
    expect(await page.getByRole('button', { name: 'Rectangle' }).count()).toBe(0)
    await expectFloor(page.getByRole('button', { name: 'Edit' }))
    await close(page)
  }, 60_000)

  test('the menu of a drawing that is read offers no reset, and one that is edited does', async () => {
    const page = await openPhone('&chrome')
    const reset = page.getByRole('menuitem', { name: 'Reset the drawing' })
    await page.getByTestId('main-menu-trigger').tap()
    await page.getByRole('menuitem', { name: 'Help' }).waitFor()
    expect(await reset.count()).toBe(0)
    expect(await page.getByRole('menuitem', { name: 'Shape library' }).count()).toBe(0)
    await page.getByTestId('main-menu-trigger').tap()
    await page.getByRole('button', { name: 'Edit' }).tap()
    await page.getByTestId('main-menu-trigger').tap()
    await reset.waitFor()
    await page.getByRole('menuitem', { name: 'Shape library' }).tap()
    await page.locator('.layer-ui__library').waitFor()
    await close(page)
  }, 60_000)

  test('Edit shows the chrome toolbar at the floor, and Done takes it away', async () => {
    const page = await openPhone('&chrome')
    await page.getByRole('button', { name: 'Edit' }).tap()
    const tools = page.getByRole('group', { name: 'Drawing tools' })
    await tools.waitFor()
    await expectFloor(tools.getByRole('button'))
    await expectFloor(page.getByRole('button', { name: 'Done' }))
    await expectFloor(page.getByTestId('main-menu-trigger'))
    await expectApart(page.getByTestId('main-menu-trigger'), tools)
    await page.getByRole('button', { name: 'Done' }).tap()
    await tools.waitFor({ state: 'detached' })
    await close(page)
  }, 60_000)

  test("Edit shows the editor's own toolbar at the floor where there is no chrome", async () => {
    const page = await openPhone('')
    expect(await page.locator('.App-toolbar').count()).toBe(0)
    // the editor's own way out of view mode is off: Edit is the one
    expect(await page.locator('.disable-view-mode:visible').count()).toBe(0)
    await page.getByRole('button', { name: 'Edit' }).tap()
    await page.locator('.App-toolbar').first().waitFor()
    await expectFloor(page.locator('.App-toolbar .ToolIcon__icon:visible'))
    await expectFloor(page.locator('.App-toolbar .App-toolbar__extra-tools-trigger'))
    await expectFloor(page.getByRole('button', { name: 'Done' }))
    await expectApart(page.getByRole('button', { name: 'Done' }), page.locator('.App-bottom-bar'))
    const more = await page.locator('.App-toolbar .App-toolbar__extra-tools-trigger').boundingBox()
    expect(more!.x + more!.width).toBeLessThanOrEqual(390)
    await close(page)
  }, 60_000)

  test('a focused field of the editor is 16 px, so the page is not zoomed to it', async () => {
    const page = await openPhone('')
    await page.getByRole('button', { name: 'Edit' }).tap()
    await page.getByTestId('main-menu-trigger').tap()
    // the hex field of the canvas colour: 14 px in the editor's own sheet
    await page.locator('.excalidraw .color-picker__button.properties-trigger').tap()
    const field = page.locator('.excalidraw input.color-picker-input')
    await field.focus()
    const size = await field.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
    expect(size).toBeGreaterThanOrEqual(16)
    await close(page)
  }, 60_000)

  test('a drag on the canvas does not scroll the page', async () => {
    const page = await openPhone('&chrome&tall')
    const scrolls = await page.evaluate(
      () => document.documentElement.scrollHeight > window.innerHeight,
    )
    expect(scrolls).toBe(true)
    const before = await page.evaluate(
      () => (window.canvasApi as unknown as PhoneApi).getAppState().scrollY,
    )
    await drag(page, [200, 600], [200, 200])
    await page.waitForTimeout(300)
    expect(await page.evaluate(() => window.scrollY)).toBe(0)
    // the drag reached the canvas: in view mode it pans the drawing
    const after = await page.evaluate(
      () => (window.canvasApi as unknown as PhoneApi).getAppState().scrollY,
    )
    expect(after).not.toBe(before)
    await close(page)
  }, 60_000)
})
