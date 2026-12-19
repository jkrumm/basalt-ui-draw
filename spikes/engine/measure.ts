// Engine spike: five measures per Excalidraw version, one result file per version.
// Run: bun measure.ts [--only=M1,M2,...] <version>...   Starts its own server on a free port and stops it at the end.
import { gzipSync } from 'node:zlib'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, cpSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright-core'
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'

const ROOT = import.meta.dir
const DIST = join(ROOT, 'dist')
const RESULTS = join(ROOT, 'results')
const SHOTS = join(ROOT, 'shots')
const VIEWPORT = { width: 1280, height: 800 }

const args = process.argv.slice(2)
const only = args.find((arg) => arg.startsWith('--only='))?.slice(7).split(',') ?? ['M1', 'M2', 'M3', 'M4', 'M5']
const versions = args.filter((arg) => !arg.startsWith('--'))
if (versions.length === 0) throw new Error('usage: bun measure.ts [--only=M1,M3] <version>...')

const sh = async (cmd: string[]) => {
  const proc = Bun.spawn(cmd, { cwd: ROOT, stdout: 'inherit', stderr: 'inherit' })
  if ((await proc.exited) !== 0) throw new Error('failed: ' + cmd.join(' '))
}
const installed = () =>
  JSON.parse(readFileSync(join(ROOT, 'node_modules/@excalidraw/excalidraw/package.json'), 'utf8')).version as string

const sourceHash = () => {
  const hasher = new Bun.CryptoHasher('sha256')
  const files = [...readdirSync(join(ROOT, 'src')).sort().map((f) => 'src/' + f), 'index.html', 'reference.html', 'vite.config.ts']
  for (const file of files) hasher.update(file + '\n' + readFileSync(join(ROOT, file), 'utf8'))
  return hasher.digest('hex')
}

function serve() {
  const requests: string[] = []
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url)
      requests.push(url.pathname)
      const file = Bun.file(join(DIST, url.pathname === '/' ? 'index.html' : url.pathname))
      return (await file.exists()) ? new Response(file) : new Response('not found', { status: 404 })
    },
  })
  return { server, origin: 'http://localhost:' + server.port, requests }
}

async function open(browser: Browser, origin: string, path: string) {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 })
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.goto(origin + path)
  return { context, page, errors }
}
const ready = (page: Page) => page.waitForFunction(() => (window as any).__spike?.api, null, { timeout: 30000 })

// ---------- M1 ----------
const CHROME_SELECTORS = {
  toolbar: ['.App-toolbar', '.App-toolbar-content', '.App-menu_top__left', '.App-menu_top', '[data-testid="toolbar-rectangle"]', '.shapes-section'],
  panel: ['.selected-shape-actions', '.App-menu__left', '.App-menu_left', '.properties-content', '.color-picker'],
}
const countNodes = (page: Page, selectors: string[]) =>
  page.evaluate((sels) => Object.fromEntries(sels.map((s) => [s, document.querySelectorAll(s).length])), selectors)

async function m1(browser: Browser, origin: string) {
  const { context, page, errors } = await open(browser, origin, '/?ui=basalt&open=1')
  await ready(page)
  await page.waitForTimeout(800)
  const before = {
    toolbar: await countNodes(page, CHROME_SELECTORS.toolbar),
    panel: await countNodes(page, CHROME_SELECTORS.panel),
  }
  const classHints = await page.evaluate(() => {
    const out = new Set<string>()
    document.querySelectorAll('.excalidraw *').forEach((el) =>
      el.classList.forEach((c) => /toolbar|shape-actions|App-menu|properties|sidebar-trigger|main-menu/i.test(c) && out.add(c)),
    )
    return [...out].sort()
  })
  // the canvas sits below the basalt toolbar; draw by pointer
  const canvas = page.locator('canvas.interactive')
  const box = (await canvas.boundingBox())!
  const at = (x: number, y: number) => [box.x + x, box.y + y] as const
  const drag = async (from: readonly [number, number], to: readonly [number, number]) => {
    await page.mouse.move(...from)
    await page.mouse.down()
    await page.mouse.move(to[0], to[1], { steps: 8 })
    await page.mouse.up()
  }
  await page.getByTestId('basalt-tool-rectangle').click()
  await drag(at(200, 150), at(420, 280))
  await page.getByTestId('basalt-tool-arrow').click()
  await drag(at(200, 400), at(500, 450))
  await page.getByTestId('basalt-tool-text').click()
  await page.mouse.click(...at(600, 200))
  await page.keyboard.type('hello')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  const types = await page.evaluate(() => (window as any).__spike.api.getSceneElements().map((e: any) => e.type))
  // select the rectangle through the API, then change its stroke colour from the basalt panel
  await page.evaluate(() => {
    const api = (window as any).__spike.api
    const rect = api.getSceneElements().find((e: any) => e.type === 'rectangle')
    if (rect) api.updateScene({ appState: { selectedElementIds: { [rect.id]: true } } })
  })
  await page.waitForTimeout(200)
  const afterSelect = {
    toolbar: await countNodes(page, CHROME_SELECTORS.toolbar),
    panel: await countNodes(page, CHROME_SELECTORS.panel),
  }
  await page.getByTestId('basalt-stroke-#e03131').click()
  await page.waitForTimeout(200)
  const stroke = await page.evaluate(
    () => (window as any).__spike.api.getSceneElements().find((e: any) => e.type === 'rectangle')?.strokeColor ?? null,
  )
  await context.close()
  // positive control: the same selectors must find the editor's own toolbar and panel when its UI is on
  const control = await open(browser, origin, '/?ui=default&open=1')
  await ready(control.page)
  await seedRect(control.page)
  await control.page.waitForTimeout(500)
  const controlCounts = {
    toolbar: await countNodes(control.page, CHROME_SELECTORS.toolbar),
    panel: await countNodes(control.page, CHROME_SELECTORS.panel),
  }
  await control.context.close()
  const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0)
  const absent = sum(before.toolbar) + sum(before.panel) + sum(afterSelect.toolbar) + sum(afterSelect.panel) === 0
  const drew = ['rectangle', 'arrow', 'text'].every((t) => types.includes(t))
  const painted = stroke === '#e03131'
  return { editorChromeAbsent: absent, control: controlCounts, drewRectArrowText: drew, panelChangedStroke: painted, before, afterSelect, types, stroke, classHints, errors }
}

// ---------- M2 ----------
const snapshot = (page: Page) =>
  page.evaluate(() => {
    const read = (el: Element) => {
      const cs = getComputedStyle(el)
      const props: Record<string, string> = {}
      for (let i = 0; i < cs.length; i++) props[cs[i]!] = cs.getPropertyValue(cs[i]!)
      const attrs: Record<string, string | null> = {}
      for (const name of ['class', 'dir', 'lang', 'style']) attrs['attr:' + name] = el.getAttribute(name)
      return { props, attrs }
    }
    return { html: read(document.documentElement), body: read(document.body) }
  })

async function m2(browser: Browser, origin: string, ui: 'basalt' | 'default') {
  const { context, page, errors } = await open(browser, origin, '/?ui=' + ui)
  await page.waitForFunction(() => (window as any).__spike)
  await page.waitForTimeout(500)
  const before = await snapshot(page)
  await page.evaluate(() => (window as any).__spike.open())
  await page.waitForTimeout(1500)
  const during = await snapshot(page)
  await page.evaluate(() => (window as any).__spike.close())
  await page.waitForTimeout(800)
  const after = await snapshot(page)
  const diff = (a: typeof before, b: typeof before) => {
    const out: { node: string; kind: string; name: string; before: string | null; after: string | null }[] = []
    for (const node of ['html', 'body'] as const) {
      for (const kind of ['props', 'attrs'] as const) {
        const x = a[node][kind] as Record<string, string | null>
        const y = b[node][kind] as Record<string, string | null>
        for (const name of new Set([...Object.keys(x), ...Object.keys(y)])) {
          if (x[name] !== y[name]) out.push({ node, kind, name, before: x[name] ?? null, after: y[name] ?? null })
        }
      }
    }
    return out
  }
  const differing = diff(before, after)
  // diagnostic: remove the editor's stylesheet after unmount, to separate the sheet's rules from script writes
  await page.evaluate(() => document.querySelectorAll('link[rel="stylesheet"]').forEach((l) => /editor-/.test((l as HTMLLinkElement).href) && l.remove()))
  await page.waitForTimeout(300)
  const afterSheetRemoved = diff(before, await snapshot(page))
  const whileOpen = diff(before, during)
  await context.close()
  return {
    ui,
    differingCount: differing.length,
    differing,
    differingAfterSheetRemoved: afterSheetRemoved.length,
    differingStandardOrAttrs: differing.filter((d) => !d.name.startsWith('--')).length,
    whileOpenCount: whileOpen.length,
    whileOpenNames: whileOpen.map((d) => d.node + ' ' + d.name),
    errors,
  }
}

// ---------- M3 ----------
const STATES = [
  'empty-light', 'empty-dark', 'rectangle-tool', 'selected-rectangle', 'text-editing', 'main-menu',
  'welcome-screen', 'library-sidebar', 'colour-picker', 'context-menu', 'command-palette', 'image-export-dialog',
] as const
type State = (typeof STATES)[number]

const seedRect = (page: Page) =>
  page.evaluate(() => {
    const spike = (window as any).__spike
    const [rect] = spike.mod.convertToExcalidrawElements([
      { type: 'rectangle', x: 300, y: 250, width: 300, height: 180, backgroundColor: '#ffc9c9', fillStyle: 'solid' },
    ])
    const fixed = { ...rect, id: 'rect-1', seed: 1234, versionNonce: 99 }
    spike.api.updateScene({ elements: [fixed], appState: { selectedElementIds: { 'rect-1': true } } })
  })

// What must be in the DOM, inside the screenshotted `.excalidraw`, once a state is prepared: a state that did not open fails the run.
const EXPECT: Partial<Record<State, string>> = {
  'selected-rectangle': '.selected-shape-actions',
  'text-editing': '.excalidraw-wysiwyg',
  'main-menu': '.dropdown-menu-container, .main-menu-content, [data-testid="dropdown-menu"]',
  'welcome-screen': '.welcome-screen-center',
  'library-sidebar': '.default-sidebar',
  'colour-picker': '.color-picker-content',
  'context-menu': '.context-menu',
  'command-palette': '.command-palette-dialog',
  'image-export-dialog': '.ImageExportModal',
}

async function prepare(page: Page, state: State): Promise<'unavailable' | undefined> {
  const click = (x: number, y: number, options = {}) => page.mouse.click(x, y, options)
  switch (state) {
    case 'rectangle-tool':
      await page.evaluate(() => (window as any).__spike.api.setActiveTool({ type: 'rectangle' }))
      break
    case 'selected-rectangle':
      await seedRect(page)
      break
    case 'text-editing':
      await page.evaluate(() => (window as any).__spike.api.setActiveTool({ type: 'text' }))
      await click(400, 300)
      await page.keyboard.type('Hello')
      break
    case 'main-menu':
      await page.locator('[data-testid="main-menu-trigger"]').click()
      break
    case 'library-sidebar':
      await page.evaluate(() => (window as any).__spike.api.toggleSidebar({ name: 'default' }))
      break
    case 'colour-picker':
      await seedRect(page)
      await page.locator('.color-picker__button.properties-trigger').first().click()
      break
    case 'context-menu':
      await seedRect(page)
      await page.evaluate(() => (window as any).__spike.api.updateScene({ appState: { selectedElementIds: {} } }))
      await click(300, 340, { button: 'right' })
      break
    case 'command-palette':
      // 0.18.1 has no CommandPalette export: nothing to open, the state does not exist there
      if (!(await page.evaluate(() => !!(window as any).__spike.mod.CommandPalette))) return 'unavailable'
      await click(900, 600) // the key handlers need focus inside the editor
      await page.keyboard.press('ControlOrMeta+/')
      break
    case 'image-export-dialog':
      await click(900, 600)
      await page.keyboard.press('ControlOrMeta+Shift+E')
      break
  }
  await page.waitForTimeout(700)
  if (state === 'rectangle-tool') {
    const tool = await page.evaluate(() => (window as any).__spike.api.getAppState().activeTool.type)
    if (tool !== 'rectangle') throw new Error('state "rectangle-tool" did not open: active tool is ' + tool)
  }
  const expected = EXPECT[state]
  if (expected && (await page.locator('.excalidraw').locator(expected).count()) === 0)
    throw new Error('state "' + state + '" did not open: nothing matches ' + expected)
}

async function shoot(browser: Browser, origin: string, state: State, kind: 'app' | 'ref', version: string, tag = '') {
  const params = new URLSearchParams({ ui: 'default', theme: state === 'empty-dark' ? 'dark' : 'light', open: '1' })
  if (state === 'welcome-screen') params.set('welcome', '1')
  const { context, page, errors } = await open(browser, origin, (kind === 'app' ? '/?' : '/reference.html?') + params)
  await ready(page)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(600)
  if ((await prepare(page, state)) === 'unavailable') {
    await context.close()
    return null
  }
  await page.evaluate(() => document.fonts.ready)
  const dir = join(SHOTS, version)
  mkdirSync(dir, { recursive: true })
  const path = join(dir, state + '-' + kind + tag + '.png')
  if (errors.length > 0) throw new Error('page errors in state "' + state + '": ' + errors.join(' | '))
  await page.locator('.excalidraw').first().screenshot({ path, animations: 'disabled', caret: 'hide' })
  await context.close()
  return path
}

function compare(a: string, b: string, diffPath: string) {
  const x = PNG.sync.read(readFileSync(a))
  const y = PNG.sync.read(readFileSync(b))
  if (x.width !== y.width || x.height !== y.height)
    return { differingPixels: -1, total: x.width * x.height, percent: 100, sizeMismatch: [x.width + 'x' + x.height, y.width + 'x' + y.height] }
  const diff = new PNG({ width: x.width, height: x.height })
  const differingPixels = pixelmatch(x.data, y.data, diff.data, x.width, x.height, { threshold: 0.1 })
  if (differingPixels > 0) writeFileSync(diffPath, PNG.sync.write(diff))
  const total = x.width * x.height
  return { differingPixels, total, percent: +((differingPixels / total) * 100).toFixed(4) }
}

async function m3(browser: Browser, origin: string, version: string) {
  const rows: Record<string, unknown>[] = []
  for (const state of STATES) {
    const app = await shoot(browser, origin, state, 'app', version)
    if (app === null) {
      rows.push({ state, unavailable: 'this version does not export CommandPalette' })
      continue
    }
    const ref = (await shoot(browser, origin, state, 'ref', version))!
    const ref2 = (await shoot(browser, origin, state, 'ref', version, '-2'))!
    const vsRef = compare(app, ref, join(SHOTS, version, state + '-diff.png'))
    const noise = compare(ref, ref2, join(SHOTS, version, state + '-noise.png'))
    rows.push({ state, appVsReference: vsRef, referenceVsReference: noise })
  }
  const worst = Math.max(...rows.filter((r) => r.appVsReference).map((r) => (r.appVsReference as { percent: number }).percent))
  return { threshold: 0.1, limitPercent: 0.1, worstPercent: worst, allWithinLimit: worst <= 0.1, states: rows }
}

// ---------- M4 ----------
const gz = (path: string) => gzipSync(readFileSync(path), { level: 9 }).length

async function m4(browser: Browser, origin: string) {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 })
  const page = await context.newPage()
  const log: { url: string; phase: string }[] = []
  let phase = 'initial'
  page.on('request', (request) => log.push({ url: request.url(), phase }))
  await page.goto(origin + '/?ui=default')
  await page.waitForLoadState('networkidle')
  phase = 'editor'
  await page.click('#open')
  await ready(page)
  // a text element makes the editor request its fonts
  await page.evaluate(() => {
    const spike = (window as any).__spike
    const [text] = spike.mod.convertToExcalidrawElements([{ type: 'text', x: 200, y: 200, text: 'Hello Excalifont' }])
    spike.api.updateScene({ elements: [text] })
  })
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(1500)
  await context.close()
  const web = log.filter((entry) => /^https?:/.test(entry.url))
  const foreign = web.filter((entry) => new URL(entry.url).origin !== origin).map((entry) => entry.url)
  const ext = (url: string) => /\.(js|css)$/.test(new URL(url).pathname)
  const files = (p: string) => [...new Set(web.filter((e) => e.phase === p && ext(e.url) && new URL(e.url).origin === origin).map((e) => new URL(e.url).pathname))]
  const lazy = files('editor')
  const initial = files('initial')
  const manifest = JSON.parse(readFileSync(join(DIST, '.vite/manifest.json'), 'utf8')) as Record<string, { file: string; css?: string[] }>
  const known = new Set(Object.values(manifest).flatMap((m) => [m.file, ...(m.css ?? [])]).map((f) => '/' + f))
  const sizes = (list: string[], kind: string) => list.filter((f) => f.endsWith(kind)).map((f) => ({ file: f, gzip: gz(join(DIST, f)) }))
  const js = sizes(lazy, '.js')
  const css = sizes(lazy, '.css')
  const jsBytes = js.reduce((a, b) => a + b.gzip, 0)
  const cssBytes = css.reduce((a, b) => a + b.gzip, 0)
  const fontRequests = web.filter((e) => /\.woff2?(\?|$)/.test(e.url)).map((e) => new URL(e.url).pathname)
  return {
    lazyJsGzipBytes: jsBytes,
    lazyCssGzipBytes: cssBytes,
    lazyJsPlus5: Math.ceil(jsBytes * 1.05),
    lazyCssPlus5: Math.ceil(cssBytes * 1.05),
    lazyJsFiles: js,
    lazyCssFiles: css,
    initialFiles: initial,
    lazyFilesNotInManifest: lazy.filter((f) => !known.has(f)),
    foreignRequests: foreign,
    fontRequests,
  }
}

// ---------- M5 ----------
async function m5(browser: Browser, origin: string) {
  // the scene arrives as initialData, as a loaded drawing file would
  const { context, page, errors } = await open(browser, origin, '/?ui=default&open=1&seed=embed')
  await ready(page)
  const result = await page.evaluate(async () => {
    const spike = (window as any).__spike
    await new Promise((r) => setTimeout(r, 2000))
    const liveCards = [...document.querySelectorAll('.excalidraw *')].filter((el) => el.childElementCount === 0 && el.textContent === 'NOTE-CARD').length
    const embeddableNodes = [...document.querySelectorAll('[class*="mbeddable"]')].map((el) => el.className)
    const elements = spike.api.getSceneElements()
    const data = { elements, appState: { exportBackground: true }, files: spike.api.getFiles() }
    const describe = (out: any) =>
      out instanceof Blob ? { kind: 'blob', size: out.size } : out?.outerHTML !== undefined ? { kind: 'svg', text: out.outerHTML as string } : { kind: typeof out }
    const legacy = typeof spike.mod.exportToSvg === 'function'
    const svg = async (extra: object) =>
      describe(legacy ? await spike.mod.exportToSvg({ ...data, ...extra }) : await spike.mod.exportScene({ data, type: 'svg', config: extra }))
    const plain = await svg({})
    const withEmbeds = await svg({ renderEmbeddables: true })
    const png = legacy
      ? describe(await spike.mod.exportToBlob({ ...data, mimeType: 'image/png' }))
      : describe(await spike.mod.exportScene({ data, type: 'png' }))
    const view = (s: any) => ({
      containsCard: s.text?.includes('NOTE-CARD') ?? false,
      length: s.text?.length ?? 0,
      hasForeignObject: s.text?.includes('foreignObject') ?? false,
      hasIframe: s.text?.includes('<iframe') ?? false,
      hasLink: s.text?.includes('/note/42') ?? false,
      head: s.text?.slice(0, 1500) ?? '',
    })
    return {
      exportApi: legacy ? 'exportToSvg and exportToBlob' : 'exportScene (exportToSvg and exportToBlob are not exported)',
      elementTypes: elements.map((e: any) => e.type),
      customData: elements[0]?.customData ?? null,
      liveCards,
      embeddableNodes,
      svgPlain: view(plain),
      svgRenderEmbeddables: view(withEmbeds),
      png,
    }
  })
  await context.close()
  return { ...result, errors }
}

// ---------- driver ----------
mkdirSync(RESULTS, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true })
for (const version of versions) {
  if (installed() !== version) await sh(['bun', 'add', '-E', '@excalidraw/excalidraw@' + version])
  rmSync(join(ROOT, 'public/excalidraw/fonts'), { recursive: true, force: true })
  mkdirSync(join(ROOT, 'public/excalidraw'), { recursive: true })
  cpSync(join(ROOT, 'node_modules/@excalidraw/excalidraw/dist/prod/fonts'), join(ROOT, 'public/excalidraw/fonts'), { recursive: true })
  const build = ['./node_modules/.bin/vite', 'build']
  // on the factory host a build runs in a test slot; elsewhere it runs as is
  await sh(Bun.which('factory') ? ['factory', 'slot', 'run', '--name', 'engine vite build', '--', ...build] : build)
  const { server, origin, requests } = serve()
  const file = join(RESULTS, version + '.json')
  const result: Record<string, unknown> = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
  Object.assign(result, { version, measuredOn: new Date().toISOString().slice(0, 10), sourceSha256: sourceHash(), chrome: browser.version() })
  try {
    if (only.includes('M1')) result.M1 = await m1(browser, origin)
    if (only.includes('M2')) result.M2 = { basalt: await m2(browser, origin, 'basalt'), default: await m2(browser, origin, 'default') }
    if (only.includes('M3')) result.M3 = await m3(browser, origin, version)
    if (only.includes('M4')) result.M4 = await m4(browser, origin)
    if (only.includes('M5')) result.M5 = await m5(browser, origin)
  } finally {
    server.stop(true)
  }
  writeFileSync(file, JSON.stringify(result, null, 2) + '\n')
  console.log('wrote ' + file + ' (' + requests.length + ' requests served)')
}
await browser.close()
