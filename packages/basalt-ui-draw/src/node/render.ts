// A drawing as a PNG or an SVG: the package's own export page (dist/export, built from export-page/) in an
// installed Chrome, Edge or Firefox. The page is served to the browser from memory and every other request is
// refused, so a render needs no network and a drawing cannot make it fetch anything.

import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { DrawingFile } from '../core/index.js'

export type RenderFormat = 'png' | 'svg'

export interface RenderOptions {
  /** `png` by default. */
  as?: RenderFormat
  /** 1 by default. */
  scale?: number
  /** Also on when the drawing's `exportWithDarkMode` is. */
  dark?: boolean
  /** A CSS colour or `transparent`; by default the drawing's own background. */
  background?: string
  /** A browser to start instead of the installed one. */
  browserPath?: string
}

export interface ExportPageOptions {
  as: RenderFormat
  scale: number
  dark: boolean
  background?: string
}

export interface ExportPageDoc {
  elements: unknown[]
  appState?: Record<string, unknown>
  files?: Record<string, unknown>
}

export type RenderErrorCode = 'no-browser' | 'missing-peer' | 'not-built' | 'failed'

export class RenderError extends Error {
  override readonly name = 'RenderError'
  readonly code: RenderErrorCode

  constructor(code: RenderErrorCode, message: string) {
    super(message)
    this.code = code
  }
}

const ORIGIN = 'http://basalt-ui-draw.invalid'
const TIMEOUT = 60_000
const NOT_THERE = /is not found at|executable doesn't exist|Cannot find Firefox installation/
/** The same from dist/node and src/node: both are two levels below the package. */
const EXPORT_DIR = fileURLToPath(new URL('../../dist/export/', import.meta.url))

/** The fonts of the installed editor. */
function fontsDir(): string {
  let entry: string
  try {
    entry = fileURLToPath(import.meta.resolve('@excalidraw/excalidraw'))
  } catch {
    throw new RenderError('missing-peer', '@excalidraw/excalidraw is not installed')
  }
  // The entry is dist/prod/index.js or dist/dev/index.js; the fonts are in prod.
  return join(dirname(dirname(entry)), 'prod', 'fonts')
}

async function playwright(): Promise<typeof import('playwright-core')> {
  try {
    return await import('playwright-core')
  } catch {
    throw new RenderError('missing-peer', 'playwright-core is not installed')
  }
}

/** The file the page asks for, or `null`: only the built page and the editor's fonts. */
function fileFor(pathname: string, fonts: string): string | null {
  if (pathname === '/') return join(EXPORT_DIR, 'index.html')
  if (pathname === '/export.js') return join(EXPORT_DIR, 'export.js')
  if (!pathname.startsWith('/fonts/')) return null
  const file = resolve(fonts, `.${decodeURIComponent(pathname.slice('/fonts'.length))}`)
  return file.startsWith(`${fonts}${sep}`) ? file : null
}

const CONTENT_TYPES: Record<string, string> = {
  html: 'text/html',
  js: 'text/javascript',
  woff2: 'font/woff2',
}

interface Browser {
  browser: import('playwright-core').Browser
  close(): Promise<void>
}

/** Chromium is killed, not closed: closing Google Chrome takes ten seconds (docs/spikes/render.md, R1). */
export async function chromiumOf(
  chromium: typeof import('playwright-core').chromium,
  options: { channel?: string; executablePath?: string },
): Promise<Browser> {
  const server = await chromium.launchServer(options)
  try {
    const browser = await chromium.connect(server.wsEndpoint())
    return { browser, close: () => server.kill() }
  } catch (error) {
    await server.kill().catch(() => undefined)
    throw error
  }
}

async function launch(browserPath: string | undefined): Promise<Browser> {
  const { chromium, firefox } = await playwright()
  const firefoxOf = async (executablePath?: string): Promise<Browser> => {
    const browser = await firefox.launch({
      channel: 'moz-firefox',
      ...(executablePath === undefined ? {} : { executablePath }),
    })
    return { browser, close: () => browser.close() }
  }
  const attempts: (() => Promise<Browser>)[] =
    browserPath === undefined
      ? [
          () => chromiumOf(chromium, { channel: 'chrome' }),
          () => chromiumOf(chromium, { channel: 'msedge' }),
          ...[
            '/usr/bin/chromium',
            '/usr/bin/chromium-browser',
            '/Applications/Chromium.app/Contents/MacOS/Chromium',
          ]
            .filter((path) => existsSync(path))
            .map((executablePath) => () => chromiumOf(chromium, { executablePath })),
          () => firefoxOf(),
        ]
      : [
          () =>
            /firefox/i.test(basename(browserPath))
              ? firefoxOf(browserPath)
              : chromiumOf(chromium, { executablePath: browserPath }),
        ]
  let broken: string | undefined
  for (const attempt of attempts) {
    try {
      return await attempt()
    } catch (error) {
      // A browser that is not there is the next one's turn; one that is there and fails is worth naming.
      const [first = ''] = (error instanceof Error ? error.message : String(error)).split('\n')
      if (!NOT_THERE.test(first)) broken ??= first
    }
  }
  const why = broken === undefined ? '' : ` (one did not start: ${broken})`
  throw new RenderError('no-browser', `a Chrome, Edge or Firefox is needed${why}`)
}

export async function renderDrawing(
  doc: DrawingFile,
  options: RenderOptions & { as: 'svg' },
): Promise<string>
export async function renderDrawing(
  doc: DrawingFile,
  options?: RenderOptions & { as?: 'png' },
): Promise<Uint8Array>
export async function renderDrawing(
  doc: DrawingFile,
  options?: RenderOptions,
): Promise<Uint8Array | string>
/** The bytes of a PNG, or the text of an SVG. */
export async function renderDrawing(
  doc: DrawingFile,
  options: RenderOptions = {},
): Promise<Uint8Array | string> {
  const page: ExportPageOptions = {
    as: options.as ?? 'png',
    scale: options.scale ?? 1,
    dark: options.dark ?? false,
    ...(options.background === undefined ? {} : { background: options.background }),
  }
  if (!existsSync(join(EXPORT_DIR, 'export.js'))) {
    throw new RenderError('not-built', `no export page in ${EXPORT_DIR}`)
  }
  const fonts = fontsDir()
  const { browser, close } = await launch(options.browserPath)
  try {
    const tab = await browser.newPage()
    await tab.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      const file = url.origin === ORIGIN ? fileFor(url.pathname, fonts) : null
      const body = file === null ? null : await readFile(file).catch(() => null)
      if (file === null || body === null) return route.abort()
      const contentType =
        CONTENT_TYPES[file.slice(file.lastIndexOf('.') + 1)] ?? 'application/octet-stream'
      return route.fulfill({ body, contentType })
    })
    await tab.goto(`${ORIGIN}/`, { timeout: TIMEOUT })
    let timer: ReturnType<typeof setTimeout> | undefined
    const result = await Promise.race([
      tab.evaluate(
        ([scene, given]) => {
          const { exportScene } = globalThis as unknown as {
            exportScene: (doc: ExportPageDoc, options: ExportPageOptions) => Promise<string>
          }
          return exportScene(scene, given)
        },
        [doc as ExportPageDoc, page] as const,
      ),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`no result after ${TIMEOUT / 1000} s`)), TIMEOUT)
      }),
    ]).finally(() => clearTimeout(timer))
    return page.as === 'svg' ? result : new Uint8Array(Buffer.from(result, 'base64'))
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    // Playwright puts its own name in front and the page's stack behind.
    const [first = 'the export failed'] = message
      .replace(/^(?:\w+\.)?evaluate: (?:Error: )?/, '')
      .split('\n')
    throw new RenderError('failed', first)
  } finally {
    await close()
  }
}
