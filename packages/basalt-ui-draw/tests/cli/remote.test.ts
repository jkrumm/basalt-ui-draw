// The remote verbs as an agent runs them, against the package's own routes over a memory Workspace in a test
// server, with a stub for the token check and the share routes of apps/server.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WorkspaceError, createMemoryWorkspace, parseDrawing } from '../../src/core/index.js'
import type { DrawingFile, Workspace } from '../../src/core/index.js'
import { drawRoutes } from '../../src/elysia/index.js'
import { CLI, HELLO } from './run.js'
import type { Result } from './run.js'

const TOKEN = 'bud_the-test-token-that-must-never-be-printed'
const ID = 'a.excalidraw'

let hosted: Workspace
let shares: Map<string, string>
let shared: number
let agents: string[]
let server: ReturnType<typeof Bun.serve>
const dirs: string[] = []
let root: string
let env: Record<string, string>

function serve(request: Request): Response | Promise<Response> {
  agents.push(request.headers.get('user-agent') ?? '')
  if (request.headers.get('authorization') !== `Bearer ${TOKEN}`) {
    return Response.json({ type: 'unauthorized', detail: 'The token is unknown.' }, { status: 401 })
  }
  const url = new URL(request.url)
  if (url.pathname === '/api/share') {
    const drawingId = url.searchParams.get('id') ?? ''
    const id = [...shares].find(([, drawing]) => drawing === drawingId)?.[0] ?? `link${++shared}`
    shares.set(id, drawingId)
    return Response.json({ id, url: `ignored/s/${id}`, updatedAt: '' })
  }
  if (url.pathname === '/api/shares') {
    return Response.json({ shares: [...shares].map(([id, drawingId]) => ({ id, drawingId })) })
  }
  if (url.pathname.startsWith('/api/shares/')) {
    shares.delete(url.pathname.slice('/api/shares/'.length))
    return new Response(null, { status: 204 })
  }
  return drawRoutes({ workspaceFor: () => hosted }).handle(request)
}

beforeAll(() => {
  server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: serve })
})
afterAll(() => server.stop(true))

const temporary = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'draw-remote-'))
  dirs.push(dir)
  return dir
}

beforeEach(() => {
  hosted = createMemoryWorkspace()
  shares = new Map()
  shared = 0
  agents = []
  root = temporary()
  env = {
    XDG_CONFIG_HOME: temporary(),
    XDG_STATE_HOME: temporary(),
    BASALT_UI_DRAW_URL: '',
    BASALT_UI_DRAW_TOKEN: '',
    BASALT_UI_DRAW_ROOT: '',
  }
})
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** Async, unlike `cli`: the server that answers runs in this process. */
async function run(
  args: string[],
  options: { stdin?: string; env?: Record<string, string>; folder?: string } = {},
): Promise<Result> {
  const child = Bun.spawn([process.execPath, CLI, '--root', options.folder ?? root, ...args], {
    env: { ...process.env, ...env, ...options.env },
    stdin: new TextEncoder().encode(options.stdin ?? ''),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, stderr, exit] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  expect(stdout + stderr).not.toContain(TOKEN)
  return { exit, stdout, stderr }
}

const origin = (): string => `http://127.0.0.1:${server.port}`
const login = () => run(['login', '--url', origin(), '--token', '-'], { stdin: `${TOKEN}\n` })

function hello(): DrawingFile {
  const parsed = parseDrawing(readFileSync(HELLO, 'utf8'))
  if (!parsed.ok) throw new Error('the fixture does not parse')
  return parsed.doc
}

/** The drawing with its first element changed, as another writer would leave it. */
function changed(doc: DrawingFile, x: number): DrawingFile {
  const [first, ...rest] = doc.elements
  if (first === undefined) throw new Error('the drawing is empty')
  return { ...doc, elements: [{ ...first, x, version: first.version + 1 }, ...rest] }
}

const localFile = (folder = root): DrawingFile =>
  JSON.parse(readFileSync(join(folder, ID), 'utf8')) as DrawingFile
const writeLocal = (doc: DrawingFile): void => writeFileSync(join(root, ID), JSON.stringify(doc))

async function writeHosted(x: number): Promise<void> {
  const { doc, rev } = await hosted.read(ID)
  await hosted.save(ID, changed(doc, x), rev)
}

const xOf = (doc: DrawingFile): unknown => doc.elements[0]?.x

/** Logged in, with `a.excalidraw` pushed. */
async function synced(): Promise<void> {
  await login()
  writeLocal(hello())
  expect((await run(['push', ID])).stdout).toBe(`pushed ${ID}\n`)
}

describe('login', () => {
  test('stores the url and token in a 0600 file and prints no token', async () => {
    const result = await login()

    expect(result).toEqual({ exit: 0, stdout: `logged in to ${origin()}\n`, stderr: '' })
    const file = join(env['XDG_CONFIG_HOME'] ?? '', 'basalt-ui-draw/remote.json')
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ url: origin(), token: TOKEN })
    expect(agents[0]).toMatch(/^basalt-ui-draw-cli\/\d+\.\d+\.\d+/)
  })

  test('takes the token from the environment, and never as an argument', async () => {
    const fromEnv = await run(['login', '--url', origin()], {
      env: { BASALT_UI_DRAW_TOKEN: TOKEN },
    })
    expect(fromEnv.exit).toBe(0)

    expect((await run(['login', `--token=${TOKEN}`])).exit).toBe(2)
    expect((await run(['login', TOKEN])).exit).toBe(2)
  })

  test('a refused or missing token exits 3, plain http to another machine 2', async () => {
    const refused = await run(['login', '--url', origin(), '--token', '-'], { stdin: 'bud_no' })
    expect(refused.exit).toBe(3)
    expect(refused.stderr).toContain('run basalt-ui-draw login')
    expect((await run(['login', '--url', origin()])).exit).toBe(3)
    expect((await run(['login', '--url', 'http://example.com'])).exit).toBe(2)
  })

  test('without a login every remote verb exits 3 with one line', async () => {
    for (const args of [
      ['push', ID],
      ['pull', ID],
      ['publish', ID],
    ]) {
      expect(await run(args)).toEqual({
        exit: 3,
        stdout: '',
        stderr: 'not logged in: run basalt-ui-draw login\n',
      })
    }
  })

  test('the stored token is not sent to another url', async () => {
    await login()
    const elsewhere = { BASALT_UI_DRAW_URL: `http://localhost:${server.port}` }
    agents = []

    expect((await run(['publish', ID], { env: elsewhere })).exit).toBe(3)
    expect(agents).toEqual([])
  })

  test('an unreachable instance exits 7', async () => {
    const result = await run(['publish', ID], {
      env: { BASALT_UI_DRAW_URL: 'http://127.0.0.1:1', BASALT_UI_DRAW_TOKEN: TOKEN },
    })
    expect(result.exit).toBe(7)
    expect(result.stderr.trimEnd().split('\n')).toHaveLength(1)
  })
})

describe('pull and push', () => {
  test('a round trip between two folders', async () => {
    await synced()
    const other = temporary()

    expect((await run(['pull', '--all'], { folder: other })).stdout).toBe(`pulled ${ID}\n`)
    expect(localFile(other)).toEqual(localFile())

    await writeHosted(400)
    expect((await run(['pull', ID])).stdout).toBe(`pulled ${ID}\n`)
    expect(xOf(localFile())).toBe(400)

    writeLocal(changed(localFile(), 500))
    expect((await run(['push', '--all'])).stdout).toBe(`pushed ${ID}\n`)
    expect(xOf((await hosted.read(ID)).doc)).toBe(500)
    expect((await run(['push', '--all'])).stdout).toBe(`unchanged ${ID}\n`)
  })

  test('push refuses a stale base until --force keeps the local copy', async () => {
    await synced()
    await writeHosted(400)
    writeLocal(changed(localFile(), 500))

    expect(await run(['push', ID])).toEqual({
      exit: 1,
      stdout: '',
      stderr: `hosted copy changed: run basalt-ui-draw pull ${ID}\n`,
    })
    expect(xOf((await hosted.read(ID)).doc)).toBe(400)
    const every = await run(['push', '--all'])
    expect(every.exit).toBe(1)
    expect(every.stderr).toContain(`${ID}: hosted copy changed`)

    expect((await run(['push', ID, '--force'])).exit).toBe(0)
    expect(xOf((await hosted.read(ID)).doc)).toBe(500)
  })

  test('push --all --force leaves a drawing the folder did not change', async () => {
    await synced()
    await writeHosted(400)

    expect((await run(['push', '--all', '--force'])).stdout).toBe(`unchanged ${ID}\n`)
    expect(xOf((await hosted.read(ID)).doc)).toBe(400)
  })

  test('pull refuses a changed local copy until --force takes the hosted one', async () => {
    await synced()
    await writeHosted(400)
    writeLocal(changed(localFile(), 500))

    expect(await run(['pull', ID])).toEqual({
      exit: 1,
      stdout: '',
      stderr: 'local copy changed since the last sync: use --force to take the hosted one\n',
    })
    expect(xOf(localFile())).toBe(500)

    expect((await run(['pull', ID, '--force'])).exit).toBe(0)
    expect(xOf(localFile())).toBe(400)
    expect((await run(['history', ID])).stdout.trim()).not.toBe('')
  })

  test('pull refuses a local change of the background or the grid', async () => {
    await synced()
    await writeHosted(400)
    writeLocal({ ...localFile(), appState: { viewBackgroundColor: '#ffc9c9', gridSize: 20 } })

    const result = await run(['pull', ID])

    expect(result.exit).toBe(1)
    expect(result.stderr).toContain('local copy changed since the last sync')
    expect(localFile().appState).toMatchObject({ gridSize: 20 })
  })

  test('an error of the hosted side points at the hosted drawing', async () => {
    await synced()
    hosted.read = () => Promise.reject(new WorkspaceError('invalid-file', `${ID} does not parse`))

    expect(await run(['pull', ID])).toEqual({
      exit: 1,
      stdout: '',
      stderr: `${ID} does not parse: open ${origin()}/d/${ID}\n`,
    })
  })

  test('a drawing removed from the instance is pushed again only with --force', async () => {
    await synced()
    await hosted.trash(ID)
    writeLocal(changed(localFile(), 500))

    expect((await run(['push', ID])).exit).toBe(1)
    expect((await run(['push', ID, '--force'])).exit).toBe(0)
    expect(xOf((await hosted.read(ID)).doc)).toBe(500)

    // Unchanged since the last sync and still written: the hosted copy is gone.
    await hosted.trash(ID)
    expect((await run(['push', ID, '--force'])).stdout).toBe(`pushed ${ID}\n`)
  })

  test('a missing drawing exits 4, an id beside --all 2', async () => {
    await login()

    expect((await run(['pull', ID])).exit).toBe(4)
    expect((await run(['push', ID])).exit).toBe(4)
    expect((await run(['push', ID, '--all'])).exit).toBe(2)
  })

  test('a quota answer exits 1 with the sentence of the server', async () => {
    await login()
    writeLocal(hello())
    hosted.save = () => Promise.reject(new WorkspaceError('quota', 'an account keeps 1 drawing'))

    const result = await run(['push', ID])
    expect(result.exit).toBe(1)
    expect(result.stderr).toBe(`an account keeps 1 drawing: open ${origin()}/d/${ID}\n`)
  })
})

describe('publish', () => {
  test('gives one link however often, and revoke ends it', async () => {
    await synced()

    const first = await run(['publish', ID])
    expect(first).toEqual({ exit: 0, stdout: `${origin()}/s/link1\n`, stderr: '' })
    expect((await run(['publish', ID])).stdout).toBe(first.stdout)

    expect((await run(['publish', ID, '--revoke'])).exit).toBe(0)
    expect(shares.size).toBe(0)
    expect((await run(['publish', ID, '--revoke'])).exit).toBe(4)
  })

  test('a drawing the instance does not have exits 4', async () => {
    await login()

    const result = await run(['publish', ID])
    expect(result.exit).toBe(4)
    expect(result.stderr).toContain('push it first')
  })
})
