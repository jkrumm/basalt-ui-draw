import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Browser, Page } from 'playwright-core'
import { launchChrome } from './chrome.js'

// Builds fixtures/canvas-host and checks in headless Chrome what only the real editor can show: the shipped shapes
// are in the library the chrome opens, a shape the user adds survives a reload, the settings reach the editor and a
// template opens as a drawing. `DRAW_SHOTS=<dir>` writes a screenshot of each step there.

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
  outDir = mkdtempSync(join(tmpdir(), 'library-host-'))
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

interface CanvasApi {
  getSceneElements(): { id: string; isDeleted: boolean }[]
  getAppState(): {
    isLoading: boolean
    gridModeEnabled: boolean
    gridSize: number
    objectsSnapModeEnabled: boolean
  }
}
declare global {
  interface Window {
    canvasApi: CanvasApi
  }
}

const shot = async (page: Page, name: string): Promise<void> => {
  const dir = process.env['DRAW_SHOTS']
  if (dir !== undefined) await page.screenshot({ path: join(dir, `${name}.png`) })
}

const loaded = async (page: Page): Promise<void> => {
  await page.locator('.excalidraw').first().waitFor()
  await page.waitForFunction(() => window.canvasApi?.getAppState().isLoading === false, null, {
    timeout: 30_000,
  })
  await page.waitForLoadState('networkidle')
}

async function open(): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await page.goto(`${origin}/?library`)
  await loaded(page)
  return page
}

/** The drawn units of the library, one preview each. */
const previews = (page: Page) => page.locator('.library-unit__dragger > svg')

const menuItem = async (page: Page, name: string): Promise<void> => {
  await page.getByTestId('main-menu-trigger').click()
  await page.getByRole('menuitem', { name }).click()
}

const storedItems = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const raw = localStorage.getItem('basalt:draw:library')
    return raw === null
      ? []
      : (JSON.parse(raw) as { value: { id: string }[] }).value.map((entry) => entry.id)
  })

describe('the library', () => {
  test('opens from the menu, keeps a shape the user adds and shows it after a reload', async () => {
    const page = await open()
    // Drawn first: a press on the canvas closes the undocked sidebar.
    await page.getByRole('button', { name: 'Rectangle' }).click()
    await page.mouse.move(300, 350)
    await page.mouse.down()
    await page.mouse.move(460, 450, { steps: 6 })
    await page.mouse.up()
    await menuItem(page, 'Shape library')
    await page.locator('.layer-ui__library').waitFor()
    // the eight shipped shapes, each once, and the selection the library offers to add
    await previews(page).nth(8).waitFor()
    await page.waitForTimeout(500)
    await shot(page, 'library')
    expect(await previews(page).count()).toBe(9)
    expect(await storedItems(page)).toEqual([])
    // its plus pulses, so it never counts as stable
    await page.locator('.library-unit__adder').first().click({ force: true })
    await page.waitForFunction(() => localStorage.getItem('basalt:draw:library')?.includes('"id"'))
    const own = await storedItems(page)
    expect(own).toHaveLength(1)
    expect(own[0]).not.toStartWith('basalt:')

    await page.reload()
    await loaded(page)
    await menuItem(page, 'Shape library')
    await previews(page).nth(8).waitFor()
    await page.waitForTimeout(500)
    expect(await previews(page).count()).toBe(9)
    await shot(page, 'library-reloaded')
    expect(await storedItems(page)).toEqual(own)
    await page.close()
  }, 90_000)

  test('its empty hint is readable, in light and dark', async () => {
    for (const colorScheme of ['light', 'dark'] as const) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme })
      await page.goto(`${origin}/?library`)
      await loaded(page)
      await menuItem(page, 'Shape library')
      const hint = page.locator('.library-menu-items__no-items__hint')
      await hint.waitFor()
      await page.waitForTimeout(500)
      await shot(page, `library-empty-${colorScheme}`)
      const { drawn, muted } = await hint.evaluate((element) => {
        const probe = element.appendChild(document.createElement('span'))
        probe.style.color = 'var(--basalt-ink-muted)'
        return { drawn: getComputedStyle(element).color, muted: getComputedStyle(probe).color }
      })
      expect(drawn).toBe(muted)
      await page.close()
    }
  }, 60_000)

  test('a drawing that is read has no sidebar, whose library would insert into it', async () => {
    const page = await open()
    await menuItem(page, 'Shape library')
    await page.locator('.layer-ui__library').waitFor()
    await page.evaluate(() =>
      (window.canvasApi as unknown as { updateScene(scene: unknown): void }).updateScene({
        appState: { viewModeEnabled: true },
      }),
    )
    await page.locator('.layer-ui__library').waitFor({ state: 'detached' })
    await page.getByTestId('main-menu-trigger').click()
    await page.getByRole('menuitem', { name: 'Help' }).waitFor()
    expect(await page.getByRole('menuitem', { name: 'Find on canvas' }).count()).toBe(0)
    expect(await page.getByRole('menuitem', { name: 'Shape library' }).count()).toBe(0)
    await page.close()
  }, 60_000)

  test('the canvas search opens in the same sidebar', async () => {
    const page = await open()
    await menuItem(page, 'Find on canvas')
    await page.locator('.layer-ui__search').waitFor()
    await page.close()
  }, 60_000)
})

describe('the settings', () => {
  test('apply at load and the dialog changes the editor at once', async () => {
    const page = await open()
    const state = () => page.evaluate(() => window.canvasApi.getAppState())
    expect(await state()).toMatchObject({
      gridModeEnabled: false,
      gridSize: 20,
      objectsSnapModeEnabled: true,
    })
    await menuItem(page, 'Canvas settings')
    const dialog = page.getByRole('dialog', { name: 'Canvas settings' })
    await dialog.waitFor()
    await dialog.getByRole('switch', { name: 'Grid' }).click()
    await dialog.getByRole('button', { name: '40' }).click()
    await dialog.getByRole('switch', { name: 'Snap to objects' }).click()
    await page.waitForFunction(() => window.canvasApi.getAppState().gridSize === 40)
    expect(await state()).toMatchObject({
      gridModeEnabled: true,
      objectsSnapModeEnabled: false,
    })
    await shot(page, 'settings')
    await dialog.getByRole('button', { name: 'Close' }).click()
    await dialog.waitFor({ state: 'detached' })
    await page.close()
  }, 60_000)
})

describe('the templates', () => {
  for (const [name, slug, grid] of [
    ['Architecture overview', 'overview', false],
    ['Flow with decisions', 'flow', false],
    ['Blank with grid', 'blank', true],
  ] as const) {
    test(`${name} opens as a drawing`, async () => {
      const page = await open()
      await page.getByRole('button', { name: 'Templates' }).click()
      await page.getByRole('menuitem', { name }).click()
      await loaded(page)
      await page.waitForFunction(
        (expected) => window.canvasApi.getAppState().gridModeEnabled === expected,
        grid,
      )
      const count = await page.evaluate(() => window.canvasApi.getSceneElements().length)
      expect(count > 0).toBe(name !== 'Blank with grid')
      await page.keyboard.press('Shift+Digit1')
      await page.waitForTimeout(500)
      await shot(page, slug)
      await page.close()
    }, 60_000)
  }
})
