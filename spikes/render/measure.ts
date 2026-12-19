// Measures R1 to R3 of docs/spikes/render.md. Run: bun measure.ts [r1|r2|r3]... (all when none is named)
// Prints one JSON line per measure to stdout and writes out/results.json. Needs Google Chrome installed.
import { spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'
import { chromium } from 'playwright-core'
import { build } from 'vite'

const here = import.meta.dir
const cli = join(here, 'node_modules/.bin/excalidraw')
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const chromeForTesting = process.env.CHROME_FOR_TESTING // optional second browser for a timing comparison
const outDir = join(here, 'out')
const workDir = join(here, 'work')
mkdirSync(outDir, { recursive: true })
mkdirSync(workDir, { recursive: true })

const fixtureNames = readdirSync(join(here, 'fixtures')).filter((f) => f.endsWith('.excalidraw')).sort()
const fixturePath = (name: string) => join(here, 'fixtures', name)

type Run = { code: number | null; ms: number; stdout: string; stderr: string }

// A run in a clean environment: no inherited variables, a HOME that is new, so no login can exist.
const run = (argv: string[], opts: { sandbox?: boolean; extraEnv?: Record<string, string> } = {}) =>
  new Promise<Run>((resolve) => {
    const env = { PATH: process.env.PATH ?? '', HOME: mkdtempSync(join(tmpdir(), 'render-home-')), ...opts.extraEnv }
    const profile = "(version 1)(allow default)(deny network-outbound)(allow network-outbound (remote ip \"localhost:*\"))"
    const [cmd, args] = opts.sandbox ? ['sandbox-exec', ['-p', profile, ...argv]] : [argv[0] as string, argv.slice(1)]
    const start = performance.now()
    const child = spawn(cmd as string, args as string[], { env, cwd: here })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stderr += d))
    child.on('close', (code) => resolve({ code, ms: Math.round(performance.now() - start), stdout, stderr }))
  })

const isPng = (file: string) => {
  if (!existsSync(file)) return false
  const b = readFileSync(file)
  return b.length > 8 && b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
}

const results: Record<string, unknown> = {}
const want = new Set(process.argv.slice(2).map((a) => a.toLowerCase()))
const wanted = (id: string) => want.size === 0 || want.has(id)
const report = (id: string, value: unknown) => {
  results[id] = value
  console.log(JSON.stringify({ id, ...(value as object) }))
  writeFileSync(join(outDir, 'results.json'), JSON.stringify(results, null, 2))
}

const parseSvgs = async (files: string[]) => {
  const browser = await chromium.launch({ executablePath: chrome, headless: true })
  const page = await browser.newPage()
  const texts = files.map((f) => (existsSync(f) ? readFileSync(f, 'utf8') : ''))
  const ok = await page.evaluate((all) =>
    all.map((s) => {
      if (s.length === 0) return false
      const doc = new DOMParser().parseFromString(s, 'image/svg+xml')
      return doc.querySelector('parsererror') === null && doc.documentElement.localName === 'svg'
    }), texts)
  await browser.close()
  return ok
}

// R1: PNG and SVG of every fixture, timed, in a clean environment, with the installed Chrome.
if (wanted('r1')) {
  const rows: { fixture: string; format: string; ms: number; code: number | null; valid: boolean; bytes: number }[] = []
  const files: string[] = []
  for (const name of fixtureNames) {
    for (const format of ['png', 'svg']) {
      const out = join(outDir, 'cli-' + name.replace('.excalidraw', '') + '.' + format)
      const r = await run([cli, 'render', fixturePath(name), '--out', out])
      const bytes = existsSync(out) ? readFileSync(out).length : 0
      rows.push({ fixture: name, format, ms: r.ms, code: r.code, valid: format === 'png' ? isPng(out) : false, bytes })
      if (format === 'svg') files.push(out)
    }
  }
  const svgOk = await parseSvgs(files)
  rows.filter((r) => r.format === 'svg').forEach((r, i) => (r.valid = svgOk[i] === true && r.bytes > 0))
  const slowest = rows.reduce((a, b) => (b.ms > a.ms ? b : a))
  const allValid = rows.every((r) => r.code === 0 && r.valid && r.bytes > 0)
  report('r1', {
    browser: 'installed Google Chrome (the CLI default)',
    outcome: allValid && slowest.ms <= 5000 ? 'all 10, 5 s or less each' : 'fails',
    allValid, slowestMs: slowest.ms, slowest: slowest.fixture + '.' + slowest.format,
    msMin: Math.min(...rows.map((r) => r.ms)), rows,
  })
  if (chromeForTesting) {
    const cft: { fixture: string; format: string; ms: number; code: number | null }[] = []
    for (const name of fixtureNames)
      for (const format of ['png', 'svg']) {
        const out = join(outDir, 'cft-' + name.replace('.excalidraw', '') + '.' + format)
        const r = await run([cli, 'render', fixturePath(name), '--out', out, '--browser-path', chromeForTesting])
        cft.push({ fixture: name, format, ms: r.ms, code: r.code })
      }
    report('r1-chrome-for-testing', { slowestMs: Math.max(...cft.map((r) => r.ms)), allExit0: cft.every((r) => r.code === 0), rows: cft })
  }
}

// R2: mermaid and check under no network.
if (wanted('r2')) {
  const flow = 'flowchart TD\n  A[Start] --> B{Valid?}\n  B -->|yes| C[Save]\n  B -->|no| D[Reject]\n  C --> E[Done]\n'
  const seq = 'sequenceDiagram\n  participant U as User\n  participant S as Server\n  U->>S: login\n  S-->>U: token\n  U->>S: fetch\n'
  writeFileSync(join(workDir, 'flow.mmd'), flow)
  writeFileSync(join(workDir, 'seq.mmd'), seq)

  // fixture 2 with two shapes overlapping (Lint moved onto Parse) and one arrow unbound (Parse to Render)
  const scene = JSON.parse(readFileSync(fixturePath('02-flowchart.excalidraw'), 'utf8'))
  for (const el of scene.elements as Record<string, unknown>[]) {
    if (el.id === 'd') { el.x = 230; el.y = 30 }
    if (el.id === 'dt') { el.x = 250; el.y = 47 }
    if (el.id === 'bc') { el.endBinding = null }
    if (el.id === 'c') el.boundElements = (el.boundElements as { id: string }[]).filter((b) => b.id !== 'bc')
  }
  const broken = join(workDir, '02-flowchart-broken.excalidraw')
  writeFileSync(broken, JSON.stringify(scene))

  // Control: does Chrome start under the sandbox? If not, the proxy fallback replaces it for every command.
  const sandboxControl = await run([cli, 'render', fixturePath('01-rectangle-label.excalidraw'), '--out', join(workDir, 'control.png')], { sandbox: true })
  const useSandbox = sandboxControl.code === 0 && isPng(join(workDir, 'control.png'))
  const mode = useSandbox ? 'sandbox-exec' : 'proxy'
  const proxyEnv = { NODE_USE_ENV_PROXY: '1', HTTPS_PROXY: 'http://localhost:9', HTTP_PROXY: 'http://localhost:9' }
  const go = (argv: string[]) => run(argv, useSandbox ? { sandbox: true } : { extraEnv: proxyEnv })

  const mFlow = await go([cli, 'mermaid', join(workDir, 'flow.mmd'), '--out', join(workDir, 'flow.excalidraw')])
  const mSeq = await go([cli, 'mermaid', join(workDir, 'seq.mmd'), '--out', join(workDir, 'seq.excalidraw')])
  const cOk = await go([cli, 'check', fixturePath('02-flowchart.excalidraw')])
  const cBad = await go([cli, 'check', broken])
  const count = (f: string) => (existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')).elements as unknown[]).length : 0)
  const flowElements = count(join(workDir, 'flow.excalidraw'))
  const seqElements = count(join(workDir, 'seq.excalidraw'))
  const issues = (r: Run) => { try { return JSON.parse(r.stdout) as { issues: { type: string; severity: string; message: string }[]; total: number } } catch { return undefined } }
  const bad = issues(cBad)
  const ok = issues(cOk)
  const names = (bad?.issues ?? []).map((i) => i.type + ' (' + i.severity + ')')
  const overlap = (bad?.issues ?? []).some((i) => /overlap/i.test(i.type + i.message))
  const unbound = (bad?.issues ?? []).some((i) => /unbound|bind|not attached|disconnect/i.test(i.type + i.message))
  const exits = [mFlow.code, mSeq.code, cOk.code, cBad.code]
  report('r2', {
    mode, control: { code: sandboxControl.code, ms: sandboxControl.ms },
    exits: { mermaidFlow: mFlow.code, mermaidSequence: mSeq.code, checkFixture2: cOk.code, checkBroken: cBad.code },
    flowElements, seqElements, fixture2Issues: ok?.total, brokenIssues: names, overlap, unbound,
    stderr: [mFlow, mSeq, cOk, cBad].map((r) => r.stderr.slice(0, 300)),
    brokenOutput: cBad.stdout.slice(0, 3000),
    outcome: exits.every((c) => c === 0) && flowElements >= 3 && seqElements >= 3 && overlap && unbound ? 'work' : 'need the network or an account',
  })
}

// R3: the page's own export against the CLI's PNG.
if (wanted('r3')) {
  const dist = join(here, 'dist/export-page')
  await build({
    root: join(here, 'export-page'), logLevel: 'warn', define: { 'process.env.IS_PREACT': '"false"' },
    build: { outDir: dist, emptyOutDir: true, target: 'esnext' },
  })
  cpSync(join(here, 'node_modules/@excalidraw/excalidraw/dist/prod/fonts'), join(dist, 'fonts'), { recursive: true })
  const server = Bun.serve({
    port: 0,
    fetch(req) {
      const path = new URL(req.url).pathname
      const file = Bun.file(join(dist, path === '/' ? 'index.html' : decodeURIComponent(path)))
      return file.size > 0 ? new Response(file) : new Response('not found', { status: 404 })
    },
  })
  const browser = await chromium.launch({ executablePath: chrome, headless: true })
  const page = await browser.newPage()
  page.on('pageerror', (e) => console.error('pageerror', e.message))
  await page.goto('http://localhost:' + server.port + '/')
  await page.waitForFunction(() => document.title === 'ready', undefined, { timeout: 60000 })
  const rows: { fixture: string; percent: number; cli: string; page: string; note?: string }[] = []
  for (const name of fixtureNames) {
    const scene = JSON.parse(readFileSync(fixturePath(name), 'utf8'))
    const base64 = await page.evaluate((s) => window.exportScene(s), scene)
    const pagePng = join(outDir, 'page-' + name.replace('.excalidraw', '') + '.png')
    writeFileSync(pagePng, Buffer.from(base64, 'base64'))
    const cliFile = join(outDir, 'cli-' + name.replace('.excalidraw', '') + '.png')
    if (!existsSync(cliFile)) throw new Error('run r1 first: ' + cliFile)
    const a = PNG.sync.read(readFileSync(cliFile))
    const b = PNG.sync.read(readFileSync(pagePng))
    const dims = a.width + 'x' + a.height + ' vs ' + b.width + 'x' + b.height
    if (a.width !== b.width || a.height !== b.height) {
      rows.push({ fixture: name, percent: 100, cli: a.width + 'x' + a.height, page: b.width + 'x' + b.height, note: 'dimensions differ: ' + dims })
      continue
    }
    const diff = new PNG({ width: a.width, height: a.height })
    const n = pixelmatch(a.data, b.data, diff.data, a.width, a.height, { threshold: 0.1 })
    writeFileSync(join(outDir, 'diff-' + name.replace('.excalidraw', '') + '.png'), PNG.sync.write(diff))
    rows.push({ fixture: name, percent: Math.round((n / (a.width * a.height)) * 10000) / 100, cli: a.width + 'x' + a.height, page: b.width + 'x' + b.height })
  }
  await browser.close()
  server.stop()
  const worst = rows.reduce((x, y) => (y.percent > x.percent ? y : x))
  report('r3', { worstPercent: worst.percent, worst: worst.fixture, outcome: worst.percent <= 2 ? '2 % or less' : 'more', rows })
}
