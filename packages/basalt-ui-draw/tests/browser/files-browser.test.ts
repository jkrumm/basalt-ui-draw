import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Browser, BrowserContext, Page } from 'playwright-core'
import { launchChrome } from './chrome.js'

// Builds fixtures/canvas-host and drives its files page in headless Chrome: a dropped drawing leaves the open scene
// alone, a pasted image is stored at 1600 px, and the export dialog writes its three formats.

const PACKAGE_DIR = resolve(import.meta.dir, '../..')
const FIXTURE = join(PACKAGE_DIR, 'fixtures/canvas-host')
const DRAWING = readFileSync(join(PACKAGE_DIR, 'tests/fixtures/flow.excalidraw'), 'utf8')

let outDir: string
let origin: string
let server: ReturnType<typeof Bun.serve>
let browser: Browser
let context: BrowserContext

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
  outDir = mkdtempSync(join(tmpdir(), 'files-host-'))
  const vite = join(PACKAGE_DIR, 'node_modules/vite/bin/vite.js')
  await run(
    // The files of this folder build the same fixtures at once, each into its own folder.
    ['bun', vite, 'build', '--outDir', outDir, '--emptyOutDir', '--bypass-lock'],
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
  context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    permissions: ['clipboard-read', 'clipboard-write'],
  })
}, 180_000)

afterAll(async () => {
  await browser?.close()
  await server?.stop(true)
  if (outDir) rmSync(outDir, { recursive: true, force: true })
}, 30_000)

interface Element {
  type: string
  fileId?: string
}

interface FilesWindow {
  imported: { name: string; elements: number }[]
  canvasApi: {
    getSceneElements(): Element[]
    getFiles(): Record<string, { dataURL: string }>
  }
}

async function open(query = ''): Promise<{ page: Page; errors: string[] }> {
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.goto(`${origin}/?files${query}`)
  await page.waitForFunction(
    () => (window as unknown as FilesWindow).canvasApi !== undefined,
    null,
    {
      timeout: 30_000,
    },
  )
  await page.getByText(/^Drawing .* of 5 MB$/).waitFor({ timeout: 30_000 })
  // the editor takes a paste only when it has the focus and the pointer is over its canvas
  await page.mouse.click(640, 400)
  return { page, errors }
}

const elements = (page: Page): Promise<Element[]> =>
  page.evaluate(() => (window as unknown as FilesWindow).canvasApi.getSceneElements())

/** A file drag onto the canvas, as the browser raises it. */
async function dropDrawing(page: Page): Promise<void> {
  await page.evaluate((text) => {
    const transfer = new DataTransfer()
    transfer.items.add(new File([text], 'other.excalidraw'))
    const target = document.elementFromPoint(640, 400)!
    for (const type of ['dragenter', 'dragover', 'drop']) {
      target.dispatchEvent(
        new DragEvent(type, {
          bubbles: true,
          cancelable: true,
          dataTransfer: transfer,
          clientX: 640,
          clientY: 400,
        }),
      )
    }
  }, DRAWING)
}

async function pasteImage(page: Page, width: number, height: number): Promise<void> {
  await page.evaluate(
    async ([w, h]) => {
      const canvas = document.createElement('canvas')
      canvas.width = w!
      canvas.height = h!
      const ink = canvas.getContext('2d')!
      ink.fillStyle = 'teal'
      ink.fillRect(0, 0, w! / 2, h!)
      const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'))
      const transfer = new DataTransfer()
      transfer.items.add(new File([blob], 'photo.png', { type: 'image/png' }))
      document.dispatchEvent(
        new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer }),
      )
    },
    [width, height],
  )
}

/** The pixel size of the file the first image element shows. */
const imageSize = (page: Page): Promise<[number, number] | null> =>
  page.evaluate(async () => {
    const api = (window as unknown as FilesWindow).canvasApi
    const shown = api.getSceneElements().find((element) => element.type === 'image')
    const file = shown?.fileId === undefined ? undefined : api.getFiles()[shown.fileId]
    if (file === undefined) return null
    const image = new Image()
    image.src = file.dataURL
    await image.decode()
    return [image.naturalWidth, image.naturalHeight]
  })

describe('dropping a drawing file', () => {
  test('leaves the open scene as it is and imports the file', async () => {
    const { page, errors } = await open()
    await pasteImage(page, 200, 100)
    await page.waitForFunction(
      () => (window as unknown as FilesWindow).canvasApi.getSceneElements().length === 1,
    )
    await dropDrawing(page)
    await page.waitForFunction(() => (window as unknown as FilesWindow).imported.length === 1)
    await page.waitForTimeout(500)
    expect((await elements(page)).length).toBe(1)
    expect(await page.evaluate(() => (window as unknown as FilesWindow).imported)).toEqual([
      { name: 'other', elements: (JSON.parse(DRAWING) as { elements: unknown[] }).elements.length },
    ])
    expect(errors).toEqual([])
    await page.close()
  }, 120_000)

  test("without the hook the editor's own drop replaces the scene", async () => {
    const { page } = await open('&plain')
    await dropDrawing(page)
    await page.waitForFunction(
      () => (window as unknown as FilesWindow).canvasApi.getSceneElements().length > 0,
      null,
      { timeout: 30_000 },
    )
    await page.close()
  }, 120_000)
})

describe('pasting an image', () => {
  test('a 3200 by 1600 image is stored at 1600 by 800, and the toast says so', async () => {
    const { page, errors } = await open()
    await pasteImage(page, 3200, 1600)
    await page.getByText(/^Image scaled to 1600 px \(.+ to .+\)$/).waitFor({ timeout: 30_000 })
    await page.waitForTimeout(500)
    expect(await imageSize(page)).toEqual([1600, 800])
    expect(errors).toEqual([])
    await page.close()
  }, 120_000)

  test('a 1500 px image, above the editor default of 1440, is not touched', async () => {
    const { page } = await open()
    await pasteImage(page, 1500, 300)
    await page.waitForFunction(
      () => (window as unknown as FilesWindow).canvasApi.getSceneElements().length === 1,
    )
    await page.waitForTimeout(500)
    expect(await imageSize(page)).toEqual([1500, 300])
    await page.close()
  }, 120_000)
})

describe('the export dialog', () => {
  async function download(page: Page): Promise<{ name: string; bytes: Buffer }> {
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download' }).click(),
    ])
    // The browser is reached over a socket, so a download has no local path until it is saved.
    const saved = join(outDir, file.suggestedFilename())
    await file.saveAs(saved)
    return { name: file.suggestedFilename(), bytes: readFileSync(saved) }
  }

  async function openDialog(page: Page): Promise<void> {
    await page.getByTestId('main-menu-trigger').click()
    await page.getByRole('menuitem', { name: 'Export' }).click()
    await page.getByRole('dialog', { name: 'Export the drawing' }).waitFor()
  }

  test('writes PNG at the chosen scale, SVG and .excalidraw, and copies a PNG', async () => {
    const { page, errors } = await open()
    await pasteImage(page, 200, 100)
    await page.waitForFunction(
      () => (window as unknown as FilesWindow).canvasApi.getSceneElements().length === 1,
    )

    await openDialog(page)
    if (process.env['FILES_SHOT'] !== undefined) {
      await page.waitForTimeout(500)
      await page.screenshot({ path: process.env['FILES_SHOT'] })
    }
    const one = await download(page)
    expect(one.name).toBe('plan.png')
    await openDialog(page)
    await page.getByRole('button', { name: '2x' }).click()
    const two = await download(page)
    expect(two.bytes.readUInt32BE(16)).toBe(one.bytes.readUInt32BE(16) * 2)

    await openDialog(page)
    await page.getByRole('button', { name: 'SVG' }).click()
    const svg = await download(page)
    expect(svg.name).toBe('plan.svg')
    expect(svg.bytes.toString('utf8')).toStartWith('<svg')

    await openDialog(page)
    await page.getByRole('button', { name: '.excalidraw' }).click()
    const json = await download(page)
    expect(json.name).toBe('plan.excalidraw')
    expect(JSON.parse(json.bytes.toString('utf8'))).toMatchObject({ type: 'excalidraw' })

    await openDialog(page)
    await page.getByRole('button', { name: 'Copy PNG' }).click()
    await page.getByText('PNG copied to the clipboard').waitFor()
    expect(errors).toEqual([])
    await page.close()
  }, 120_000)
})
