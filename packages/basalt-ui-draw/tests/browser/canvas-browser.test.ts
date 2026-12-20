import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Browser, Page } from 'playwright-core'
import { launchChrome } from './chrome.js'

// Builds fixtures/canvas-host (Vite, Tailwind 4, basalt-ui) with its fonts copied, serves it, and drives
// headless Chrome through the three targets of the canvas: html and body left as found, the lazy chunk within
// budgets.json, and nothing of the editor on a route that does not mount DrawCanvas.

const PACKAGE_DIR = resolve(import.meta.dir, '../..')
const FIXTURE = join(PACKAGE_DIR, 'fixtures/canvas-host')

interface ManifestEntry {
  file: string
  css?: string[]
  imports?: string[]
  isEntry?: boolean
}

let outDir: string
let origin: string
let server: ReturnType<typeof Bun.serve>
let browser: Browser
/** Files the entry page loads by itself: its script, its static imports and their styles. */
const eager = new Set<string>()

function eagerFiles(manifest: Record<string, ManifestEntry>): void {
  const seen = new Set<string>()
  const visit = (key: string): void => {
    if (seen.has(key)) return
    seen.add(key)
    const entry = manifest[key]
    if (entry === undefined) return
    eager.add('/' + entry.file)
    for (const css of entry.css ?? []) eager.add('/' + css)
    for (const next of entry.imports ?? []) visit(next)
  }
  visit('index.html')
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

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), 'canvas-host-'))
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
  eagerFiles(
    JSON.parse(readFileSync(join(outDir, '.vite/manifest.json'), 'utf8')) as Record<
      string,
      ManifestEntry
    >,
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

async function open(path: string): Promise<{ page: Page; requests: string[]; errors: string[] }> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const requests: string[] = []
  const errors: string[] = []
  page.on('request', (request) => requests.push(new URL(request.url()).pathname))
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.goto(origin + path)
  await page.waitForLoadState('networkidle')
  return { page, requests, errors }
}

const snapshot = (page: Page) =>
  page.evaluate(() => {
    const read = (el: Element): Record<string, string | null> => {
      const computed = getComputedStyle(el)
      const out: Record<string, string | null> = {}
      for (let i = 0; i < computed.length; i++)
        out[computed[i]!] = computed.getPropertyValue(computed[i]!)
      for (const name of ['class', 'dir', 'lang', 'style'])
        out['attr:' + name] = el.getAttribute(name)
      return out
    }
    return { html: read(document.documentElement), body: read(document.body) }
  })

type Snapshot = Awaited<ReturnType<typeof snapshot>>

function differing(before: Snapshot, after: Snapshot): string[] {
  const out: string[] = []
  for (const node of ['html', 'body'] as const) {
    const a = before[node]
    const b = after[node]
    for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (a[name] !== b[name]) out.push(`${node} ${name}: ${a[name]} -> ${b[name]}`)
    }
  }
  return out
}

const gzipSize = (path: string): number =>
  Bun.gzipSync(readFileSync(join(outDir, path)), { level: 9 }).length

describe('canvas in a basalt-ui host', () => {
  test('budgets.json is the spike numbers times 1.05, rounded up to the next KB', () => {
    const budgets = JSON.parse(readFileSync(join(PACKAGE_DIR, 'budgets.json'), 'utf8')) as {
      jsGzip: number
      cssGzip: number
    }
    const spike = readFileSync(join(PACKAGE_DIR, '../../docs/spikes/engine.md'), 'utf8')
    const row = /JS (\d+) bytes in \d+ files, CSS (\d+) bytes/.exec(spike)
    if (row === null) throw new Error('docs/spikes/engine.md has no M4 numbers')
    const up = (bytes: number): number => Math.ceil((bytes * 1.05) / 1024) * 1024
    expect(budgets).toEqual({ jsGzip: up(Number(row[1])), cssGzip: up(Number(row[2])) })
  })

  test('a route that does not mount DrawCanvas requests no editor file and no font', async () => {
    const { page, requests, errors } = await open('/')
    // the host's own fonts load eagerly; the editor's are scripts, styles and /draw-assets
    const editor = requests.filter(
      (path) => path.startsWith('/draw-assets/') || (/\.(js|css)$/.test(path) && !eager.has(path)),
    )
    expect(editor).toEqual([])
    expect(eager.size).toBeGreaterThan(0)
    expect(errors).toEqual([])
    await page.close()
  })

  test('html and body are as found after the canvas unmounts, and the lazy chunk is within budget', async () => {
    const budgets = JSON.parse(readFileSync(join(PACKAGE_DIR, 'budgets.json'), 'utf8')) as {
      jsGzip: number
      cssGzip: number
    }
    const { page, requests, errors } = await open('/')
    const before = await snapshot(page)

    await page.click('#canvas')
    await page.waitForFunction(
      () => Boolean((window as unknown as { canvasApi?: unknown }).canvasApi),
      null,
      { timeout: 30_000 },
    )
    await page.locator('.excalidraw').first().waitFor()
    await page.waitForLoadState('networkidle')
    const during = await snapshot(page)
    expect(differing(before, during).length).toBeGreaterThan(0) // the editor really wrote to html while open

    const lazy = [
      ...new Set(requests.filter((path) => path.startsWith('/assets/') && !eager.has(path))),
    ]
    const js = lazy
      .filter((path) => path.endsWith('.js'))
      .reduce((sum, path) => sum + gzipSize(path), 0)
    const css = lazy
      .filter((path) => path.endsWith('.css'))
      .reduce((sum, path) => sum + gzipSize(path), 0)
    expect(js).toBeGreaterThan(0)
    expect(css).toBeGreaterThan(0)
    expect(js).toBeLessThanOrEqual(budgets.jsGzip)
    expect(css).toBeLessThanOrEqual(budgets.cssGzip)
    expect(requests.some((path) => path.startsWith('/draw-assets/fonts/'))).toBe(true)

    await page.click('#home')
    await page.waitForFunction(() => document.querySelector('.excalidraw') === null)
    await page.waitForTimeout(500)
    expect(differing(before, await snapshot(page))).toEqual([])

    // and the editor opens again, with its styles back
    await page.click('#canvas')
    await page.locator('.excalidraw').first().waitFor()
    const dark = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--zIndex-modal'),
    )
    expect(dark.trim()).not.toBe('')
    expect(errors).toEqual([])
    await page.close()
  }, 120_000)
})

interface LiveWindow {
  agentWrite(id: string, x: number): Promise<boolean>
  storedIds(): Promise<string[]>
  canvasApi?: { getSceneElements(): { id: string; type: string }[] }
}

const canvasIds = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    (window as unknown as LiveWindow).canvasApi!.getSceneElements().map((e) => e.id),
  )

const shows = (page: Page, id: string, timeout: number) =>
  page.waitForFunction(
    (wanted) =>
      (window as unknown as LiveWindow).canvasApi
        ?.getSceneElements()
        .some((e) => e.id === wanted) === true,
    id,
    { timeout, polling: 20 },
  )

const write = (page: Page, id: string, x: number): Promise<boolean> =>
  page.evaluate(([name, at]) => (window as unknown as LiveWindow).agentWrite(name, at), [
    id,
    x,
  ] as const)

describe('live view on the real editor', () => {
  test("an agent's write shows within 2 s, also mid-stroke and before the editor was ready, and both sides are saved", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.goto(origin + '/?document')
    await page.waitForFunction(() => 'agentWrite' in window)
    expect(await write(page, 'early', 100)).toBe(true)
    await shows(page, 'early', 30_000)

    await page.mouse.click(400, 600) // the editor takes keys once it has focus
    await page.keyboard.press('r')
    await page.mouse.move(600, 400)
    await page.mouse.down()
    await page.mouse.move(700, 460, { steps: 4 })
    const started = performance.now()
    expect(await write(page, 'mid', 300)).toBe(true)
    await shows(page, 'mid', 2000)
    expect(performance.now() - started).toBeLessThan(2000)
    await page.mouse.move(760, 500, { steps: 4 })
    await page.mouse.up()

    await page.waitForTimeout(3000) // past the autosave debounce
    const onCanvas = (await canvasIds(page)).toSorted()
    expect(onCanvas).toHaveLength(3)
    expect(onCanvas).toContain('early')
    expect(onCanvas).toContain('mid')
    const stored = await page.evaluate(() => (window as unknown as LiveWindow).storedIds())
    expect(stored.toSorted()).toEqual(onCanvas)
    expect(await page.getByText('This drawing changed elsewhere').count()).toBe(0)
    expect(errors).toEqual([])
    await page.close()
  }, 120_000)
})

interface FitWindow {
  canvasApi?: {
    getAppState(): {
      scrollX: number
      scrollY: number
      zoom: { value: number }
      width: number
      height: number
    }
    getSceneElements(): { x: number; y: number; width: number; height: number }[]
  }
}

/** Each element's box on screen, and the canvas it has to lie in. */
const onScreen = (page: Page) =>
  page.evaluate(() => {
    const api = (window as unknown as FitWindow).canvasApi!
    const { scrollX, scrollY, zoom, width, height } = api.getAppState()
    const boxes = api.getSceneElements().map((e) => ({
      left: (e.x + scrollX) * zoom.value,
      top: (e.y + scrollY) * zoom.value,
      right: (e.x + e.width + scrollX) * zoom.value,
      bottom: (e.y + e.height + scrollY) * zoom.value,
    }))
    return { boxes, width, height, zoom: zoom.value }
  })

describe('a drawing opens on the real editor', () => {
  test('at 100 % and in view when it already fits', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await page.goto(origin + '/?document&chrome&small')
    await page.waitForFunction(() => {
      const api = (window as unknown as FitWindow).canvasApi
      return api !== undefined && api.getAppState().scrollX !== 0
    })
    const view = await onScreen(page)
    expect(view.zoom).toBe(1)
    expect(view.boxes).toHaveLength(1)
    expect(view.boxes[0]!.left).toBeGreaterThanOrEqual(0)
    expect(view.boxes[0]!.right).toBeLessThanOrEqual(view.width)
    await page.close()
  }, 60_000)

  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    test(`with all of its elements in view at ${width} px`, async () => {
      const page = await browser.newPage({ viewport: { width, height } })
      await page.goto(origin + '/?document&chrome&far')
      await page.waitForFunction(() => {
        const api = (window as unknown as FitWindow).canvasApi
        return api !== undefined && api.getAppState().zoom.value < 1
      })
      const view = await onScreen(page)
      expect(view.boxes).toHaveLength(2)
      expect(view.zoom).toBeLessThan(1)
      for (const box of view.boxes) {
        expect(box.left).toBeGreaterThanOrEqual(0)
        expect(box.top).toBeGreaterThanOrEqual(0)
        expect(box.right).toBeLessThanOrEqual(view.width)
        expect(box.bottom).toBeLessThanOrEqual(view.height)
      }
      await page.close()
    }, 60_000)
  }
})
