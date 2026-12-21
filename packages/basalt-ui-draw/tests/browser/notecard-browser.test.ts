import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Browser, Page } from 'playwright-core'
import { launchChrome } from './chrome.js'

// The test reads src as text, never imports it: a module of basalt-ui loaded before the React tests register their DOM
// would see no document for the rest of the run.

// Builds fixtures/notecard-host (Vite, Tailwind 4, basalt-ui), serves it and drives headless Chrome: the card draws the
// note's text in the live editor, a plain URL embed draws as it does without the note card's props, the insert works with
// the editor's own convertToExcalidrawElements, and the export follows the spike's M5 row.

const PACKAGE_DIR = resolve(import.meta.dir, '../..')
const FIXTURE = join(PACKAGE_DIR, 'fixtures/notecard-host')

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
  outDir = mkdtempSync(join(tmpdir(), 'notecard-host-'))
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

interface NoteCardWindow {
  notecard: {
    ready: boolean
    opened: string[]
    exportSvg(): Promise<string>
    insert(noteId: string): Promise<void>
    paint(card: { title: string; lines: string[]; width: number; height: number }): string
    elements(): { type: string; link?: string; customData?: { noteId?: string }; id: string }[]
  }
}

async function open(query: string): Promise<{ page: Page; errors: string[] }> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(String(error)))
  // the embed's own page is not under test, and the run needs no network
  await page.route(/youtube\.com/, (route) => route.abort())
  await page.goto(`${origin}/${query}`)
  await page.waitForFunction(() => (window as unknown as NoteCardWindow).notecard.ready, null, {
    timeout: 30_000,
  })
  await page.locator('.excalidraw').first().waitFor()
  return { page, errors }
}

/** What the editor drew for the plain URL embed: its frame's tag, source and attributes. */
const youtubeEmbeds = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.excalidraw iframe')]
      .filter((frame) => frame.getAttribute('src')?.includes('youtube.com/embed/'))
      .map((frame) => ({
        src: frame.getAttribute('src'),
        allow: frame.getAttribute('allow'),
        sandbox: frame.getAttribute('sandbox'),
        parent: frame.parentElement?.className,
      })),
  )

describe('note card in the editor', () => {
  test("the card draws the note's text, and its title opens the note through the host", async () => {
    const { page, errors } = await open('')
    const card = page.locator('[data-note-card="hello"]')
    await card.getByRole('listitem').first().waitFor({ timeout: 30_000 })
    expect(await card.getByRole('listitem').allTextContents()).toEqual(['one', 'two', 'three'])
    expect(await card.getByRole('heading', { name: 'Hello' }).count()).toBe(0) // the title bar says it
    // the editor passes pointer events to an embeddable once it is active: a double click activates it
    await card.dblclick({ force: true })
    await card.getByRole('button', { name: 'Hello' }).first().click()
    await card.getByRole('button', { name: 'Open note' }).click()
    expect(
      await page.evaluate(() => (window as unknown as NoteCardWindow).notecard.opened),
    ).toEqual(['hello', 'hello'])
    expect(errors).toEqual([])
    await page.close()
  }, 120_000)

  test('a plain URL embed draws as it does without the note card props, and the note: link is no iframe', async () => {
    const withProps = await open('')
    const without = await open('?plain')
    await withProps.page.locator('[data-note-card="hello"]').waitFor({ timeout: 30_000 })
    await without.page.waitForTimeout(1500)
    const [a, b] = await Promise.all([youtubeEmbeds(withProps.page), youtubeEmbeds(without.page)])
    expect(b.length).toBeGreaterThan(0) // the embed really draws on the plain page
    expect(a).toEqual(b)
    expect(await without.page.locator('[data-note-card]').count()).toBe(0)
    await withProps.page.close()
    await without.page.close()
  }, 120_000)

  test("insert, with the editor's own convertToExcalidrawElements, adds one linked card that draws", async () => {
    const { page } = await open('')
    const before = await page.evaluate(
      () => (window as unknown as NoteCardWindow).notecard.elements().length,
    )
    await page.evaluate(() => (window as unknown as NoteCardWindow).notecard.insert('hello'))
    const elements = await page.evaluate(() =>
      (window as unknown as NoteCardWindow).notecard.elements(),
    )
    expect(elements.length).toBe(before + 1)
    const added = elements.at(-1)!
    expect(added).toMatchObject({
      type: 'embeddable',
      link: 'note:hello',
      customData: { noteId: 'hello' },
    })
    await page.waitForFunction(
      () => document.querySelectorAll('[data-note-card="hello"]').length === 2,
    )
    await page.close()
  }, 120_000)
})

describe('note card in an export', () => {
  const spike = readFileSync(join(PACKAGE_DIR, '../../docs/spikes/engine.md'), 'utf8')
  const outcome = /^\| M5 \|.*\| (rendered|placeholder) \| [^|]* \|$/m.exec(spike)?.[1]

  test("the package exports as the spike's M5 row says", () => {
    const source = readFileSync(join(PACKAGE_DIR, 'src/react/notecard/export.ts'), 'utf8')
    const built = /NOTE_CARD_EXPORT[^=\n]*= '(rendered|placeholder)'/.exec(source)?.[1]
    expect(outcome).toBeDefined()
    expect(built).toBe(outcome)
  })

  test("the SVG after the registered transforms holds the card's title, the saved scene keeps the embeddable", async () => {
    const { page } = await open('')
    await page.locator('[data-note-card="hello"]').waitFor({ timeout: 30_000 })
    const svg = await page.evaluate(() =>
      (window as unknown as NoteCardWindow).notecard.exportSvg(),
    )
    const saved = await page.evaluate(() =>
      (window as unknown as NoteCardWindow).notecard.elements(),
    )
    expect(saved.filter((element) => element.type === 'image')).toEqual([])
    expect(saved.find((element) => element.customData?.noteId === 'hello')?.type).toBe('embeddable')

    if (outcome === 'rendered') {
      // The editor's export would draw the card itself: nothing is replaced.
      expect(svg).not.toContain('data:image/png')
      await page.close()
      return
    }

    // placeholder: the title is drawn into a PNG, so the SVG holds it as pixels. They are the pixels the painter
    // makes for that title and for no other.
    const png = /href="(data:image\/png;base64,[^"]+)"/.exec(svg)?.[1]
    expect(png).toBeDefined()
    const painted = await page.evaluate(
      (card) => (window as unknown as NoteCardWindow).notecard.paint(card),
      { title: 'Hello', lines: ['one', 'two', 'three'], width: 320, height: 220 },
    )
    const other = await page.evaluate(
      (card) => (window as unknown as NoteCardWindow).notecard.paint(card),
      { title: 'Jello', lines: ['one', 'two', 'three'], width: 320, height: 220 },
    )
    expect(png).toBe(painted)
    expect(png).not.toBe(other)
    const size = await page.evaluate(
      (url) =>
        new Promise<[number, number]>((done) => {
          const image = new Image()
          image.onload = () => done([image.naturalWidth, image.naturalHeight])
          image.src = url
        }),
      png!,
    )
    expect(size).toEqual([640, 440])
    expect(svg).toContain('<image')
    await page.close()
  }, 120_000)
})
