import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Browser, Page } from 'playwright-core'
import { drawPalette } from '../../src/react/theme/palette.js'
import { WAIT_MS } from '../setup/budget'
import { launchChrome } from './chrome.js'

// Builds fixtures/canvas-host with its fonts copied, serves it, and checks in headless Chrome that the chrome is
// basalt's: the main menu holds exactly the kept items, the welcome screen shows while the drawing is empty, the
// three slots show what a host passes, the toolbar sets the editor's tool and the panel restyles what is selected.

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
  outDir = mkdtempSync(join(tmpdir(), 'chrome-host-'))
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

interface Element {
  id: string
  type: string
  isDeleted: boolean
  strokeColor: string
  roughness: number
  strokeWidth: number
  version: number
  versionNonce: number
}
interface CanvasApi {
  getSceneElements(): Element[]
  getAppState(): { activeTool: { type: string }; isLoading: boolean }
  updateScene(scene: unknown): void
}
declare global {
  interface Window {
    canvasApi: CanvasApi
    hostItemRan?: boolean
  }
}

async function openChrome(extras = false): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await page.goto(`${origin}/?bare&chrome${extras ? '&extras' : ''}`)
  await page.locator('.excalidraw').first().waitFor()
  await page.waitForFunction(() => Boolean(window.canvasApi), null, { timeout: 30_000 })
  await page.waitForFunction(() => window.canvasApi.getAppState().isLoading === false)
  await page.waitForLoadState('networkidle')
  return page
}

const elements = (page: Page): Promise<Element[]> =>
  page.evaluate(() => window.canvasApi.getSceneElements().filter((element) => !element.isDeleted))

/** Draws one rectangle with the toolbar and the pointer, and leaves it selected. */
async function drawRectangle(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Rectangle' }).click()
  await page.mouse.move(420, 300)
  await page.mouse.down()
  await page.mouse.move(640, 430, { steps: 6 })
  await page.mouse.up()
  await page.getByRole('group', { name: 'Properties' }).waitFor()
}

describe('the main menu', () => {
  test('holds the kept items and nothing of the engine that this tool does not use', async () => {
    const page = await openChrome()
    await page.getByTestId('main-menu-trigger').click()
    const menu = page.getByTestId('dropdown-menu')
    await menu.waitFor()
    const labels = await menu
      .locator('.dropdown-menu-item__text, [data-testid=canvas-background-label]')
      .allTextContents()
    expect(labels.map((label) => label.trim())).toEqual([
      'Find on canvas',
      'Shape library',
      'Help',
      'Reset the drawing',
      'Apply clean look to this drawing',
      'Apply hand-drawn look to this drawing',
      'Canvas background',
      'Look: clean or hand-drawn',
    ])
    const text = (await menu.innerText()).toLowerCase()
    for (const banned of ['excalidraw+', 'collaboration', 'save to']) {
      expect(text).not.toContain(banned)
    }
    await page.close()
  }, 60_000)

  test('find on canvas opens the editor search in the sidebar', async () => {
    const page = await openChrome()
    await page.getByTestId('main-menu-trigger').click()
    await page.getByRole('menuitem', { name: 'Find on canvas' }).click()
    await page.locator('.layer-ui__search').waitFor({ timeout: WAIT_MS })
    await page.close()
  }, 60_000)

  test('the look item switches the stored look', async () => {
    const page = await openChrome()
    await page.getByTestId('main-menu-trigger').click()
    await page.getByRole('menuitem', { name: 'Look: clean or hand-drawn' }).click()
    await page.waitForFunction(
      () => localStorage.getItem('basalt:draw:look')?.includes('hand-drawn') === true,
    )
    await page.close()
  }, 60_000)

  test('switching the look keeps the page background the user chose', async () => {
    const page = await openChrome()
    await page.evaluate(() => {
      window.canvasApi.updateScene({ appState: { viewBackgroundColor: '#e7f5ff' } })
    })
    await page.getByTestId('main-menu-trigger').click()
    await page.getByRole('menuitem', { name: 'Look: clean or hand-drawn' }).click()
    await page.waitForFunction(
      () => localStorage.getItem('basalt:draw:look')?.includes('hand-drawn') === true,
    )
    await page.waitForTimeout(300)
    const background = await page.evaluate(
      () =>
        (window.canvasApi.getAppState() as unknown as { viewBackgroundColor: string })
          .viewBackgroundColor,
    )
    expect(background).toBe('#e7f5ff')
    await page.close()
  }, 60_000)

  test('reset empties the drawing as one undo step and shows the welcome screen again', async () => {
    const page = await openChrome()
    await drawRectangle(page)
    expect(await elements(page)).toHaveLength(1)
    await page.getByTestId('main-menu-trigger').click()
    await page.getByRole('menuitem', { name: 'Reset the drawing' }).click()
    await page.getByRole('heading', { name: 'Start drawing' }).waitFor()
    expect(await elements(page)).toHaveLength(0)
    await page.mouse.click(900, 600)
    await page.keyboard.press('ControlOrMeta+z')
    await page.waitForFunction(() =>
      window.canvasApi.getSceneElements().some((element) => !element.isDeleted),
    )
    await page.close()
  }, 60_000)
})

describe('the restyle items', () => {
  test('clean look is one undo step on a rough drawing', async () => {
    const page = await openChrome()
    await drawRectangle(page)
    // an older drawing: hand-drawn lines in the editor's default stroke
    await page.evaluate(() => {
      const rough = window.canvasApi.getSceneElements().map((element) => ({
        ...element,
        roughness: 1,
        strokeColor: '#1e1e1e',
        version: element.version + 1,
      }))
      window.canvasApi.updateScene({ elements: rough, captureUpdate: 'IMMEDIATELY' })
    })
    await page.getByTestId('main-menu-trigger').click()
    await page.getByRole('menuitem', { name: 'Apply clean look to this drawing' }).click()
    await page.waitForFunction(() =>
      window.canvasApi.getSceneElements().every((element) => element.roughness === 0),
    )
    const [clean] = await elements(page)
    expect(clean).toMatchObject({ roughness: 0, strokeColor: '#18181b' })

    // the click that leaves the menu deselects the shape, which is an undo step of its own: undo until the roughness is back
    await page.mouse.click(900, 600)
    const rough = (): Promise<boolean> =>
      page.evaluate(() => window.canvasApi.getSceneElements().some((e) => e.roughness === 1))
    for (let press = 0; press < 3 && !(await rough()); press += 1) {
      await page.keyboard.press('ControlOrMeta+z')
      await page.waitForTimeout(500)
    }
    // the stroke came back in the same step as the roughness
    expect((await elements(page))[0]).toMatchObject({ roughness: 1, strokeColor: '#1e1e1e' })
    await page.close()
  }, 60_000)
})

describe('the welcome screen', () => {
  test('shows its heading on an empty drawing and not after one rectangle', async () => {
    const page = await openChrome()
    const heading = page.getByRole('heading', { name: 'Start drawing' })
    await heading.waitFor()
    await drawRectangle(page)
    await heading.waitFor({ state: 'detached' })
    await page.close()
  }, 60_000)
})

describe('the slots', () => {
  test('a host item ends the menu; the top right and the footer show what the host passes', async () => {
    const page = await openChrome(true)
    await page.getByTestId('host-top-right').waitFor()
    await page.getByTestId('host-footer').waitFor()
    await page.getByTestId('main-menu-trigger').click()
    const hostItem = page.getByRole('menuitem', { name: 'Host item' })
    await hostItem.waitFor()
    // the host's item follows the look item: it is the last of the menu
    expect((await page.getByRole('menuitem').last().innerText()).trim()).toBe('Host item')
    await hostItem.click()
    await page.waitForFunction(() => window.hostItemRan === true)
    await page.close()
  }, 60_000)

  test('with no slot given the top right and the footer hold nothing of the host', async () => {
    const page = await openChrome()
    expect(await page.getByTestId('host-top-right').count()).toBe(0)
    expect(await page.getByTestId('host-footer').count()).toBe(0)
    // the engine's own zoom control stays
    await page.getByRole('button', { name: 'Zoom in' }).waitFor()
    await page.close()
  }, 60_000)
})

describe('the toolbar', () => {
  test('replaces the engine toolbar and sets the active tool', async () => {
    const page = await openChrome()
    expect(await page.locator('.App-toolbar, .shapes-section').count()).toBe(0)
    await page.getByRole('button', { name: 'Ellipse' }).click()
    await page.waitForFunction(() => window.canvasApi.getAppState().activeTool.type === 'ellipse')
    // an engine shortcut moves the pressed button too
    await page.keyboard.press('r')
    await page.waitForFunction(
      () => document.querySelector('[aria-label=Rectangle]')?.hasAttribute('data-pressed') === true,
    )
    await page.close()
  }, 60_000)
})

describe('the properties panel', () => {
  test('replaces the engine panel and appears with a selection', async () => {
    const page = await openChrome()
    await drawRectangle(page)
    expect(await page.locator('.selected-shape-actions').count()).toBe(0)
    await page.close()
  }, 60_000)

  test('a colour restyles the selected element with a bumped version', async () => {
    const page = await openChrome()
    await drawRectangle(page)
    const [before] = await elements(page)
    await page.getByRole('radio', { name: 'Red' }).first().click()
    await page.waitForFunction(
      (stroke) => window.canvasApi.getSceneElements()[0]?.strokeColor === stroke,
      drawPalette().series[2],
    )
    const [after] = await elements(page)
    expect(after!.id).toBe(before!.id)
    expect(after!.version).toBeGreaterThan(before!.version)
    expect(after!.versionNonce).not.toBe(before!.versionNonce)
    await page.close()
  }, 60_000)

  test('a stroke width is the width the editor itself stores for that key', async () => {
    const page = await openChrome()
    const widths: Record<string, number> = {}
    for (const key of ['thin', 'medium', 'bold']) {
      await page.evaluate((value) => {
        window.canvasApi.updateScene({ appState: { currentItemStrokeWidthKey: value } })
      }, key)
      await drawRectangle(page)
      const drawn = await elements(page)
      widths[key] = drawn[drawn.length - 1]!.strokeWidth
      await page.keyboard.press('Escape')
    }
    expect(widths).toEqual({ thin: 1, medium: 2, bold: 4 })
    await page.close()
  }, 90_000)

  test('with nothing selected a drawing tool shows the panel and sets the next shape', async () => {
    const page = await openChrome()
    await page.getByRole('button', { name: 'Ellipse' }).click()
    await page.getByRole('group', { name: 'Properties' }).waitFor()
    await page.getByRole('radio', { name: 'Red' }).first().click()
    await page.mouse.move(420, 300)
    await page.mouse.down()
    await page.mouse.move(640, 430, { steps: 6 })
    await page.mouse.up()
    const [ellipse] = await elements(page)
    expect(ellipse!.type).toBe('ellipse')
    expect(ellipse!.strokeColor).toBe(drawPalette().series[2])
    await page.close()
  }, 60_000)
})
