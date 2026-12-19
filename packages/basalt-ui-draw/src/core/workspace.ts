// The one interface every store of drawings implements: files, the browser, a server and a client of the
// routes. Its save, conflict, trash and watch rules are written here once and tested once (conformance.ts).

import type { DrawingFile } from './format.js'
import { utf8 } from './utf8.js'

/** `folder/name.excalidraw`, `/`-separated; see `validateDrawingId`. */
export type DrawingId = string

/** Lowercase hex SHA-256 of the serialised drawing: `revOf(serialiseDrawing(doc))` in every store. */
export type Rev = string

export interface DrawingEntry {
  id: DrawingId
  rev: Rev
  /** Byte length of the serialised text. */
  size: number
  /** ISO time of the last content change. */
  updatedAt: string
  /** ISO time it went to the trash; only in a trash listing. */
  trashedAt?: string
}

export interface Listing {
  folders: string[]
  drawings: DrawingEntry[]
}

export type SaveResult =
  | { ok: true; rev: Rev }
  | { ok: false; conflict: { rev: Rev; doc: DrawingFile } }

export interface RevisionEntry {
  rev: Rev
  /** ISO time the revision was saved. */
  at: string
  size: number
  /** Who saved it and why, where the source of history knows. */
  author?: string
  message?: string
}

/** `rev: null` means the drawing is gone (trashed, moved away). */
export interface Change {
  id: DrawingId
  rev: Rev | null
}

/** `invalid-file`: a stored document that does not parse; `read` throws it, `list` still lists the entry. */
export type WorkspaceErrorCode = 'not-found' | 'exists' | 'invalid-id' | 'invalid-file' | 'quota'

export class WorkspaceError extends Error {
  override readonly name = 'WorkspaceError'
  readonly code: WorkspaceErrorCode

  constructor(code: WorkspaceErrorCode, message: string) {
    super(message)
    this.code = code
  }
}

export interface Workspace {
  /** Flat, sorted by id; `folder` filters by prefix, `trash` lists the trash instead. */
  list(options?: { folder?: string; trash?: boolean }): Promise<Listing>
  read(id: DrawingId): Promise<{ doc: DrawingFile; rev: Rev }>
  /** `baseRev` is the rev the edit started from, `null` to create; any other current rev is a conflict. */
  save(id: DrawingId, doc: DrawingFile, baseRev: Rev | null): Promise<SaveResult>
  move(from: DrawingId, to: DrawingId): Promise<void>
  mkdir(folder: string): Promise<void>
  trash(id: DrawingId): Promise<void>
  /** Brings back the newest trashed copy of `id` and returns its id. */
  restore(id: DrawingId): Promise<DrawingId>
  /** Newest first, at most `limit` (default 50). */
  history(id: DrawingId, options?: { limit?: number }): Promise<RevisionEntry[]>
  readRevision(id: DrawingId, rev: Rev): Promise<DrawingFile>
  /** Calls `onChange` for each change of `id`; returns the unsubscribe. */
  watch(id: DrawingId, onChange: (change: Change) => void): () => void
}

const MAX_SEGMENT = 200
const MAX_ID = 500
const EXTENSION = '.excalidraw'
// oxlint-disable-next-line no-control-regex -- an id may not hold a control character or NUL
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f]/

/** `null` for a valid id, else the reason it is not one. */
export function validateDrawingId(id: string): string | null {
  if (typeof id !== 'string' || id === '') return 'an id must be a non-empty string'
  if (id.length > MAX_ID) return `an id is at most ${MAX_ID} characters`
  if (id.includes('\\')) return 'an id separates folders with /, never \\'
  if (CONTROL_RE.test(id)) return 'an id may not hold a control character'
  if (!id.endsWith(EXTENSION)) return `an id ends in ${EXTENSION}`
  for (const segment of id.split('/')) {
    if (segment === '') return 'an id has no leading, trailing or double /'
    if (segment.startsWith('.')) return 'no segment of an id is ., .. or starts with .'
    if (segment.length > MAX_SEGMENT)
      return `a segment of an id is at most ${MAX_SEGMENT} characters`
  }
  return null
}

export function assertDrawingId(id: string): void {
  const reason = validateDrawingId(id)
  if (reason !== null) throw new WorkspaceError('invalid-id', `${JSON.stringify(id)}: ${reason}`)
}

interface SubtleDigest {
  subtle: { digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer> }
}

/** Lowercase hex SHA-256 of the UTF-8 bytes of `text`, through the runtime's Web Crypto. */
export async function revOf(text: string): Promise<Rev> {
  const { crypto } = globalThis as unknown as { crypto: SubtleDigest }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(text)))
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
}
