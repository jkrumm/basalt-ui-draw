// The commands that reach a hosted instance: log in with an access token, pull and push drawings against the
// revision of the last sync, and publish or revoke a read-only link. Nothing is merged: a drawing that changed on
// both sides is refused until --force says which copy wins.

import { readFile } from 'node:fs/promises'
import { WorkspaceError, assertDrawingId } from '../../core/index.js'
import type { DrawingId, Listing, Workspace } from '../../core/index.js'
import { createHttpWorkspace } from '../../http/index.js'
import type { FetchLike } from '../../http/index.js'
import { CliError, EXIT, arg, readInput, saveDrawing } from '../command.js'
import type { Command, Invocation, Output } from '../command.js'
import {
  DEFAULT_URL,
  checkToken,
  loadRemote,
  openSyncState,
  originOf,
  writeRemote,
} from '../remote-config.js'
import type { Remote, SyncState } from '../remote-config.js'

async function userAgent(): Promise<string> {
  const manifest = new URL('../../../package.json', import.meta.url)
  const { version } = JSON.parse(await readFile(manifest, 'utf8')) as { version: string }
  return `basalt-ui-draw-cli/${version}`
}

async function problemDetail(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { detail?: unknown } | null
  return typeof body?.detail === 'string' ? body.detail : `it answered ${response.status}`
}

/** `fetch` whose network failures and refused tokens are the CLI's own errors. */
function sender(origin: string): FetchLike {
  return async (input, init) => {
    let response: Response
    try {
      const answer = await fetch(input, init)
      // Read here, so a connection lost in the body is a network failure too.
      const body = await answer.arrayBuffer()
      response = new Response(body.byteLength === 0 ? null : body, answer)
    } catch (error) {
      const { message, cause } = error as Error & { cause?: { code?: string } }
      throw new CliError(
        `cannot reach ${origin}, ${cause?.code ?? message}: check the network and try again`,
        EXIT.network,
      )
    }
    if (response.status === 401 || response.status === 403) {
      const detail = await problemDetail(response)
      throw new CliError(
        `${origin} refused the token, ${detail.replace(/\.$/, '')}: run basalt-ui-draw login`,
        EXIT.auth,
      )
    }
    return response
  }
}

/** Where the hosted instance shows a drawing; without an id, its list of drawings. */
function pageOf(url: string, id?: DrawingId): string {
  return id === undefined ? url : `${url}/d/${encodeURIComponent(id)}`
}

/**
 * An error of the hosted side ends with the hosted page: every verb this CLI could name reads the folder.
 * Missing and malformed ids keep their own next command.
 */
function hostedError(url: string, id?: DrawingId): (error: unknown) => never {
  return (error) => {
    const kept =
      error instanceof CliError ||
      (error instanceof WorkspaceError &&
        (error.code === 'not-found' || error.code === 'invalid-id'))
    if (kept || !(error instanceof Error)) throw error
    // A quota refuses a first push too, and that drawing has no page: the list is where room is made.
    const full = error instanceof WorkspaceError && error.code === 'quota'
    throw new CliError(`${error.message}: open ${pageOf(url, full ? undefined : id)}`)
  }
}

interface Connection {
  url: string
  workspace: Workspace
  /** A route outside the Workspace, such as publishing's; a refusal is thrown. */
  request(method: string, path: string, id: DrawingId): Promise<Response>
}

async function connect({ url, token }: Remote): Promise<Connection> {
  const headers = { authorization: `Bearer ${token}`, 'user-agent': await userAgent() }
  const send = sender(url)
  const http = createHttpWorkspace({ baseUrl: url, headers, fetch: send })
  return {
    url,
    workspace: {
      ...http,
      read: (id) => http.read(id).catch(hostedError(url, id)),
      save: (id, doc, baseRev) => http.save(id, doc, baseRev).catch(hostedError(url, id)),
    },
    async request(method, path, id) {
      const response = await send(`${url}${path}`, { method, headers })
      if (response.ok) return response
      const exit = response.status === 404 ? EXIT.notFound : EXIT.failure
      throw new CliError(`${await problemDetail(response)}: open ${pageOf(url, id)}`, exit)
    },
  }
}

const login: Command = {
  name: 'login',
  usage: '[--url <origin>] [--token -]',
  summary: 'store a hosted instance and an access token, read from stdin or the environment',
  args: [0, 1],
  options: { url: { type: 'string' }, token: { type: 'string' } },
  folderless: true,
  async run({ args, flags }) {
    const how = 'run basalt-ui-draw login --token - and give the token on stdin'
    // Never quoted back: a token typed as an argument must not reach stderr as well.
    if (args.length > 0 || (flags['token'] !== undefined && flags['token'] !== '-')) {
      throw new CliError(`login takes no token as an argument: ${how}`, EXIT.usage)
    }
    const url = originOf(String(flags['url'] ?? (process.env['BASALT_UI_DRAW_URL'] || DEFAULT_URL)))
    const given =
      flags['token'] === '-' ? await readInput('-') : process.env['BASALT_UI_DRAW_TOKEN']
    const token = given?.trim() ?? ''
    if (token === '') throw new CliError(`no token: ${how}`, EXIT.auth)

    const { workspace } = await connect({ url, token: checkToken(token) })
    const listing = await workspace.list().catch((error: unknown) => {
      if (error instanceof CliError) throw error
      return null
    })
    if (!Array.isArray(listing?.drawings)) {
      throw new CliError(`no Draw API at ${url}: run basalt-ui-draw login --url <origin>`)
    }
    await writeRemote({ url, token })
    return { plain: `logged in to ${url}`, json: { url } }
  },
}

interface Sync {
  local: Workspace
  hosted: Workspace
  state: SyncState
  force: boolean
  all: boolean
}

type Step = (sync: Sync, id: DrawingId) => Promise<'pulled' | 'pushed' | 'unchanged'>

const notFoundAsNull = (error: unknown): null => {
  if (error instanceof WorkspaceError && error.code === 'not-found') return null
  throw error
}

const pullOne: Step = async ({ local, hosted, state, force }, id) => {
  const theirs = await hosted.read(id)
  const mine = await local.read(id).catch(notFoundAsNull)
  const same = mine?.rev === theirs.rev
  if (!same) {
    // The revision, not the scene hash: a change of the background or grid alone is a change too.
    if (mine !== null && !force && mine.rev !== state.get(id)?.rev) {
      throw new CliError(
        'local copy changed since the last sync: use --force to take the hosted one',
      )
    }
    // The fs Workspace keeps a snapshot of what this replaces.
    await saveDrawing(local, id, theirs.doc, mine?.rev ?? null)
  }
  await state.set(id, theirs.rev)
  return same ? 'unchanged' : 'pulled'
}

const pushOne: Step = async ({ local, hosted, state, force, all }, id) => {
  const mine = await local.read(id)
  const base = state.get(id)?.rev ?? null
  // `--all` leaves what it did not change alone, so --force never puts an old copy over a newer hosted one.
  if (all && base === mine.rev) return 'unchanged'
  const changed = new CliError(`hosted copy changed: run basalt-ui-draw pull ${id}`)

  let result = await hosted.save(id, mine.doc, base).catch(notFoundAsNull)
  let pushed = base !== mine.rev
  if (result === null) {
    if (!force) {
      throw new CliError(`hosted copy was removed: run basalt-ui-draw push ${id} --force`)
    }
    result = await hosted.save(id, mine.doc, null)
    pushed = true
  }
  if (!result.ok) {
    // The same content on both sides is in sync, whatever the base was.
    pushed = result.conflict.rev !== mine.rev
    if (pushed) {
      if (!force) throw changed
      // The server keeps a snapshot of what this replaces.
      if (!(await hosted.save(id, mine.doc, result.conflict.rev)).ok) throw changed
    }
  }
  await state.set(id, mine.rev)
  return pushed ? 'pushed' : 'unchanged'
}

/** One drawing, or every one of `source`; with `--all` a refused drawing does not stop the others. */
async function sync(invocation: Invocation, name: 'pull' | 'push', step: Step): Promise<Output> {
  const all = invocation.flags['all'] === true
  const [id] = invocation.args
  if (all === (id !== undefined)) {
    throw new CliError(
      `${name} takes one id or --all: run basalt-ui-draw ${name} --help`,
      EXIT.usage,
    )
  }
  if (id !== undefined) assertDrawingId(id)
  const remote = await loadRemote()
  const { workspace: hosted } = await connect(remote)
  const state = await openSyncState(invocation.root, remote.url)
  const context: Sync = {
    local: invocation.workspace,
    hosted,
    state,
    force: invocation.flags['force'] === true,
    all,
  }

  const listed = (): Promise<Listing> =>
    name === 'pull' ? hosted.list().catch(hostedError(remote.url)) : invocation.workspace.list()
  const ids = id === undefined ? (await listed()).drawings.map((entry) => entry.id) : [id]
  const drawings: { id: DrawingId; result: string }[] = []
  const refused: string[] = []
  for (const each of ids) {
    try {
      drawings.push({ id: each, result: await step(context, each) })
    } catch (error) {
      const stops = error instanceof CliError && error.exit !== EXIT.failure
      if (!all || stops || !(error instanceof Error)) throw error
      refused.push(`${each}: ${error.message}`)
    }
  }
  return {
    plain: drawings.map((entry) => `${entry.result} ${entry.id}`).join('\n'),
    json: { drawings, refused },
    warnings: refused,
    exit: refused.length === 0 ? EXIT.ok : EXIT.failure,
  }
}

const SYNC_OPTIONS = { all: { type: 'boolean' }, force: { type: 'boolean' } } as const

const pull: Command = {
  name: 'pull',
  usage: '<id>|--all [--force]',
  summary: 'take drawings from the hosted instance',
  args: [0, 1],
  options: SYNC_OPTIONS,
  notFound: 'pull --all',
  run: (invocation) => sync(invocation, 'pull', pullOne),
}

const push: Command = {
  name: 'push',
  usage: '<id>|--all [--force]',
  summary: 'send drawings to the hosted instance',
  args: [0, 1],
  options: SYNC_OPTIONS,
  run: (invocation) => sync(invocation, 'push', pushOne),
}

interface Shares {
  shares: { id: string; drawingId: string }[]
}

const publish: Command = {
  name: 'publish',
  usage: '<id> [--revoke]',
  summary: 'give a hosted drawing a read-only link, or stop sharing it',
  args: [1, 1],
  options: { revoke: { type: 'boolean' } },
  folderless: true,
  async run(invocation) {
    const id = arg(invocation, 0)
    assertDrawingId(id)
    const connection = await connect(await loadRemote())

    // A trashed or moved drawing keeps its link, so revoking does not ask for the drawing.
    if (invocation.flags['revoke'] === true) {
      const listed = await connection.request('GET', '/api/shares', id)
      const { shares } = (await listed.json()) as Shares
      const mine = shares.filter((share) => share.drawingId === id)
      if (mine.length === 0) {
        throw new CliError(`${id} has no link: run basalt-ui-draw publish ${id}`, EXIT.notFound)
      }
      for (const share of mine) {
        const path = `/api/shares/${encodeURIComponent(share.id)}`
        await connection.request('DELETE', path, id)
      }
      return { plain: `revoked the link of ${id}`, json: { id } }
    }

    if ((await connection.workspace.read(id).catch(notFoundAsNull)) === null) {
      throw new CliError(
        `${id} is not on ${connection.url}, push it first: run basalt-ui-draw push ${id}`,
        EXIT.notFound,
      )
    }
    const made = await connection.request('POST', `/api/share?id=${encodeURIComponent(id)}`, id)
    const share = (await made.json()) as { id: string }
    const url = `${connection.url}/s/${share.id}`
    return { plain: url, json: { id, url } }
  },
}

export const remoteCommands: Command[] = [login, pull, push, publish]
