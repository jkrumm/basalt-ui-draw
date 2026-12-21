import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Browser, Page } from 'playwright-core'
import { launchChrome } from './chrome.js'

// Builds fixtures/canvas-host with its fonts copied, serves it, and checks in headless Chrome that the editor's
// colour variables are basalt's in light and in dark, and that the stored look sets what a new shape is drawn with.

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
  outDir = mkdtempSync(join(tmpdir(), 'theme-host-'))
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

type Scheme = 'light' | 'dark'

async function openCanvas(scheme: Scheme, stored?: string): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  // the look is stored before the host runs; the host has no scheme provider, so the scheme is set on html
  // while the canvas is not mounted yet, as an app does when it applies the stored choice at load
  if (stored !== undefined) {
    const envelope = JSON.stringify({ v: 1, value: stored })
    await page.addInitScript({
      content: `localStorage.setItem('basalt:draw:look', ${JSON.stringify(envelope)})`,
    })
  }
  await page.goto(origin)
  await page.evaluate((value) => document.documentElement.setAttribute('data-theme', value), scheme)
  await page.click('#canvas')
  await page.locator('.excalidraw').first().waitFor()
  await page.waitForFunction(
    () => Boolean((window as unknown as { canvasApi?: unknown }).canvasApi),
    null,
    { timeout: 30_000 },
  )
  await page.waitForLoadState('networkidle')
  return page
}

/** The computed value of each editor variable beside the basalt variable it must equal. */
const readPairs = (page: Page) =>
  page.evaluate(() => {
    const editor = document.querySelector('.excalidraw')!
    const computed = getComputedStyle(editor)
    const pairs: [string, string][] = [
      ['--color-primary', '--basalt-brand'],
      ['--island-bg-color', '--basalt-raised'],
      ['--text-primary-color', '--basalt-ink'],
    ]
    return pairs.map(([editorVar, basaltVar]) => ({
      editorVar,
      editor: computed.getPropertyValue(editorVar).trim(),
      basalt: computed.getPropertyValue(basaltVar).trim(),
    }))
  })

describe('the editor in basalt colours', () => {
  for (const scheme of ['light', 'dark'] as const) {
    test(`${scheme}: the editor's variables equal basalt's`, async () => {
      const page = await openCanvas(scheme)
      const pairs = await readPairs(page)
      for (const pair of pairs) {
        expect(pair.basalt).not.toBe('')
        expect(pair.editor).toBe(pair.basalt)
      }
      await page
        .locator(`.excalidraw${scheme === 'dark' ? '' : ':not(.theme--dark)'}`)
        .first()
        .waitFor()
      expect(await page.locator('.excalidraw.theme--dark').count()).toBe(scheme === 'dark' ? 1 : 0)
      await page.close()
    }, 60_000)
  }

  test('a scheme switch with the editor open moves the variables and the editor theme', async () => {
    const page = await openCanvas('light')
    const light = await readPairs(page)
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
    await page.locator('.excalidraw.theme--dark').waitFor()
    const dark = await readPairs(page)
    for (const pair of dark) expect(pair.editor).toBe(pair.basalt)
    expect(dark.map((pair) => pair.editor)).not.toEqual(light.map((pair) => pair.editor))
    await page.close()
  }, 60_000)
})

describe('a stored page colour', () => {
  const openDocument = async (query: string) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.goto(`${origin}/?document${query}`)
    await page.waitForFunction(
      () => Boolean((window as unknown as { canvasApi?: unknown }).canvasApi),
      null,
      { timeout: 30_000 },
    )
    await page.waitForFunction(
      () =>
        (
          window as unknown as { canvasApi: { getAppState: () => { isLoading: boolean } } }
        ).canvasApi.getAppState().isLoading === false,
    )
    // the look is applied in the effect that follows the editor's first render
    await page.waitForTimeout(500)
    const colours = await page.evaluate(() => {
      const state = (
        window as unknown as {
          canvasApi: {
            getAppState: () => { viewBackgroundColor: string; currentItemStrokeColor: string }
          }
        }
      ).canvasApi.getAppState()
      return { background: state.viewBackgroundColor, stroke: state.currentItemStrokeColor }
    })
    await page.close()
    return colours
  }

  test("a saved file's page colour survives the open; a new drawing opens on the surface", async () => {
    const saved = await openDocument(`&background=${encodeURIComponent('#e7f5ff')}`)
    expect(saved.background).toBe('#e7f5ff')
    // the editor is handed `transparent` for a default page: the file stores white, the container shows the surface
    const created = await openDocument('')
    expect(created.background).toBe('transparent')
    expect(created.stroke).toBe('#18181b')
  }, 90_000)
})

describe('the stored look', () => {
  const read = async (page: Page) => {
    // the look is applied once the editor has loaded its scene, and the effect runs right after that render
    await page.waitForFunction(
      () =>
        (
          window as unknown as { canvasApi: { getAppState: () => { isLoading: boolean } } }
        ).canvasApi.getAppState().isLoading === false,
    )
    return page.evaluate(() => {
      const api = (
        window as unknown as {
          canvasApi: {
            getAppState: () => {
              currentItemRoughness: number
              currentItemFontFamily: number
              currentItemStrokeColor: string
              viewBackgroundColor: string
            }
          }
        }
      ).canvasApi
      const state = api.getAppState()
      return {
        roughness: state.currentItemRoughness,
        font: state.currentItemFontFamily,
        stroke: state.currentItemStrokeColor,
        background: state.viewBackgroundColor,
      }
    })
  }

  test('clean by default, hand-drawn when stored, each with the basalt stroke and the default page', async () => {
    const clean = await openCanvas('light')
    const a = await read(clean)
    await clean.close()
    const hand = await openCanvas('light', 'hand-drawn')
    const b = await read(hand)
    await hand.close()
    expect(a.roughness).toBe(0)
    expect(b.roughness).toBe(1)
    expect(a.font).not.toBe(b.font)
    expect(a.stroke).toBe('#18181b')
    // the stored page is white; the editor shows it as the surface (transparent) in both looks
    expect(b.background).toBe('transparent')
  }, 90_000)
})

describe('the default page on the surface of the pane', () => {
  /** Opens a document in the dark scheme; a pixel of its empty canvas and the colour of the pane around it. */
  async function read(query: string) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.goto(`${origin}/?document${query}`)
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
    await page.waitForFunction(
      () => Boolean((window as unknown as { canvasApi?: unknown }).canvasApi),
      null,
      { timeout: 30_000 },
    )
    await page.waitForFunction(
      () =>
        (
          window as unknown as { canvasApi: { getAppState: () => { isLoading: boolean } } }
        ).canvasApi.getAppState().isLoading === false,
    )
    await page.locator('.excalidraw.theme--dark').waitFor()
    await page.waitForTimeout(500)
    const shot = (await page.screenshot({
      clip: { x: 1000, y: 600, width: 8, height: 8 },
    })) as Uint8Array
    const result = await page.evaluate(
      async ({ png }) => {
        // any CSS colour to its rgb, as the browser paints it
        const rgb = (css: string): number[] => {
          const canvas = document.createElement('canvas')
          canvas.width = canvas.height = 1
          const context = canvas.getContext('2d', { willReadFrequently: true })!
          context.fillStyle = css
          context.fillRect(0, 0, 1, 1)
          return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3)
        }
        const image = new Image()
        image.src = `data:image/png;base64,${png}`
        await image.decode()
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 8
        const context = canvas.getContext('2d', { willReadFrequently: true })!
        context.drawImage(image, 0, 0)
        const pixel = [...context.getImageData(4, 4, 1, 1).data].slice(0, 3)
        // the pane around the editor: the first background up its ancestors that is not transparent
        let pane = document.querySelector('.excalidraw')!.parentElement
        while (pane !== null && getComputedStyle(pane).backgroundColor === 'rgba(0, 0, 0, 0)') {
          pane = pane.parentElement
        }
        return {
          pixel,
          pane: rgb(pane === null ? 'rgba(0, 0, 0, 0)' : getComputedStyle(pane).backgroundColor),
          container: rgb(getComputedStyle(document.querySelector('.excalidraw')!).backgroundColor),
        }
      },
      { png: Buffer.from(shot).toString('base64') },
    )
    await page.close()
    return result
  }

  const within = (a: number[], b: number[]): boolean => a.every((v, i) => Math.abs(v - b[i]!) <= 2)

  test('a default page is the colour of the pane; a page of its own is not', async () => {
    const plain = await read('')
    expect(plain.pane).not.toEqual([0, 0, 0])
    expect(within(plain.pixel, plain.pane)).toBe(true)
    // the container paints the token itself, so the colour does not depend on what is behind it
    expect(within(plain.container, plain.pane)).toBe(true)
    const upper = await read(`&background=${encodeURIComponent('#FFFFFF')}`)
    expect(within(upper.pixel, upper.pane)).toBe(true)
    const own = await read(`&background=${encodeURIComponent('#fff5e6')}`)
    expect(within(own.pixel, own.pane)).toBe(false)
  }, 120_000)
})
