// What the remote verbs keep outside the folder of drawings: the url and token of `login`, and per folder the
// rev and scene hash each drawing had at its last sync. Both under the XDG folders, so listings stay clean.

import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import type { DrawingId, Rev } from '../core/index.js'
import { CliError, EXIT } from './command.js'

export const DEFAULT_URL = 'https://draw.basalt-ui.com'
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

export interface Remote {
  /** The origin, such as `https://draw.example.com`. */
  url: string
  token: string
}

function xdgDir(variable: string, ...fallback: string[]): string {
  const value = process.env[variable]
  const base = value !== undefined && isAbsolute(value) ? value : join(homedir(), ...fallback)
  return join(base, 'basalt-ui-draw')
}

const configPath = (): string => join(xdgDir('XDG_CONFIG_HOME', '.config'), 'remote.json')

/** The origin of `url`; plain http only to this machine, since every request carries the token. */
export function originOf(url: string): string {
  const parsed = URL.canParse(url) ? new URL(url) : null
  const secure =
    parsed?.protocol === 'https:' || (parsed?.protocol === 'http:' && LOOPBACK.has(parsed.hostname))
  if (parsed === null || !secure) {
    throw new CliError(
      'the url is not an https origin: run basalt-ui-draw login --url <origin>',
      EXIT.usage,
    )
  }
  return parsed.origin
}

/** Refuses a token a header cannot hold, without quoting it: the fetch error would. */
export function checkToken(token: string): string {
  if (!/^[\x21-\x7e]+$/.test(token)) {
    throw new CliError('that is not a token: run basalt-ui-draw login', EXIT.auth)
  }
  return token
}

/** `null` when there is no file or it is not JSON. */
async function readJson(path: string): Promise<Record<string, unknown> | null> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ENOENT') return null
    throw error
  }
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** Atomic, and readable by the owner alone. */
async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temporary = `${path}.${randomUUID()}`
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: 'wx' })
  await rename(temporary, path)
}

export function writeRemote(remote: Remote): Promise<void> {
  return writeJson(configPath(), remote)
}

/**
 * The environment overrides the file. A stored token goes only to the origin it was stored for, so a changed
 * `BASALT_UI_DRAW_URL` cannot send it elsewhere.
 */
export async function loadRemote(): Promise<Remote> {
  const stored = await readJson(configPath())
  const storedUrl = typeof stored?.['url'] === 'string' ? originOf(stored['url']) : null
  const url = originOf(process.env['BASALT_UI_DRAW_URL'] || storedUrl || DEFAULT_URL)
  const kept = storedUrl === url && typeof stored?.['token'] === 'string' ? stored['token'] : ''
  const token = process.env['BASALT_UI_DRAW_TOKEN']?.trim() || kept
  if (token === '') throw new CliError('not logged in: run basalt-ui-draw login', EXIT.auth)
  return { url, token: checkToken(token) }
}

export interface SyncEntry {
  /** The instance it was synced with; an entry of another one does not count. */
  origin: string
  rev: Rev
  hash: string
}

export interface SyncState {
  get(id: DrawingId): SyncEntry | undefined
  /** Written at once, so a run that stops halfway keeps what it did. */
  set(id: DrawingId, rev: Rev, hash: string): Promise<void>
}

export async function openSyncState(root: string, origin: string): Promise<SyncState> {
  const key = createHash('sha1').update(root).digest('hex')
  const path = join(xdgDir('XDG_STATE_HOME', '.local', 'state'), `sync-${key}.json`)
  const entries = new Map(Object.entries((await readJson(path)) ?? {}) as [string, SyncEntry][])
  return {
    get(id) {
      const entry = entries.get(id)
      return entry?.origin === origin ? entry : undefined
    },
    async set(id, rev, hash) {
      entries.set(id, { origin, rev, hash })
      await writeJson(path, Object.fromEntries(entries))
    },
  }
}
