// The thumbnails of a drawing over the preview routes, keyed by id and rev as the React parts ask for them. The server
// keys an image by scene hash, so the workspace handed back notes the hash of each rev it reads or saves.

import { sceneHash } from '../core/hash.js'
import type { DrawingFile } from '../core/format.js'
import type { PreviewFormat } from '../core/preview.js'
import type { DrawingId, Rev, Workspace } from '../core/workspace.js'
import type { HttpWorkspaceOptions } from './http-workspace.js'
import type { FetchLike } from './sse-client.js'

export interface HttpPreview {
  /** A `data:` URL: an `<img>` could not send the request's headers itself. */
  url: string
  format: PreviewFormat
}

/** What `DrawProvider` takes as `previews`. */
export interface HttpPreviews {
  get(id: DrawingId, rev: Rev): Promise<HttpPreview | undefined>
  put(id: DrawingId, rev: Rev, blob: Blob, format: PreviewFormat): Promise<void>
}

/** `btoa` takes a string, and a whole image as arguments of one call overflows the stack. */
function base64(bytes: Uint8Array): string {
  let binary = ''
  for (let at = 0; at < bytes.length; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  }
  return btoa(binary)
}

/**
 * The workspace to use from here on and the previews that go with it. `options` are those the workspace was made
 * with. A rev the returned workspace has not read or saved is read once when its preview is asked for.
 */
export function withHttpPreviews<W extends Workspace>(
  workspace: W,
  options: HttpWorkspaceOptions,
): { workspace: W; previews: HttpPreviews } {
  const base = `${options.baseUrl.replace(/\/+$/, '')}${options.prefix ?? '/api'}`
  const send: FetchLike =
    options.fetch ?? ((input, init) => (globalThis.fetch as FetchLike)(input, init))
  const credentials = options.cookies === true ? ('include' as const) : undefined
  const scenes = new Map<string, Promise<string | undefined>>()
  const keyOf = (id: DrawingId, rev: Rev): string => JSON.stringify([id, rev])

  const note = (id: DrawingId, rev: Rev, doc: DrawingFile): void => {
    scenes.set(keyOf(id, rev), Promise.resolve(sceneHash(doc)))
  }

  /** The scene hash of `rev`; undefined when the drawing has moved past a rev nothing here has seen. */
  const sceneOf = (id: DrawingId, rev: Rev): Promise<string | undefined> => {
    const key = keyOf(id, rev)
    const known = scenes.get(key)
    if (known !== undefined) return known
    const read = workspace.read(id).then((current) => {
      note(id, current.rev, current.doc)
      return current.rev === rev ? sceneHash(current.doc) : undefined
    })
    scenes.set(key, read)
    // a read that failed is asked again
    read.catch(() => scenes.delete(key))
    return read
  }

  const request = async (
    id: DrawingId,
    query: Record<string, string>,
    init: RequestInit = {},
  ): Promise<Response> => {
    const given = options.headers
    const headers = new Headers((typeof given === 'function' ? await given() : given) ?? {})
    for (const [name, value] of new Headers(init.headers)) headers.set(name, value)
    return send(`${base}/preview?${new URLSearchParams({ id, ...query }).toString()}`, {
      ...init,
      headers,
      ...(credentials === undefined ? {} : { credentials }),
    })
  }

  const previews: HttpPreviews = {
    async get(id, rev) {
      const scene = await sceneOf(id, rev)
      if (scene === undefined) return undefined
      const response = await request(id, { scene })
      if (response.status === 404) return undefined
      if (!response.ok) throw new Error(`preview of ${id}: the server answered ${response.status}`)
      const type = response.headers.get('content-type') ?? 'image/png'
      const bytes = new Uint8Array(await response.arrayBuffer())
      return {
        url: `data:${type};base64,${base64(bytes)}`,
        format: response.headers.get('x-preview-format') === '2' ? 2 : 1,
      }
    },
    async put(id, rev, blob, format) {
      const scene = await sceneOf(id, rev)
      if (scene === undefined) throw new Error(`preview of ${id}: rev ${rev} is no longer current`)
      const response = await request(
        id,
        { scene, format: String(format) },
        { method: 'PUT', body: blob, headers: { 'content-type': blob.type || 'image/png' } },
      )
      if (!response.ok) throw new Error(`preview of ${id}: the server answered ${response.status}`)
    },
  }

  const noting: Workspace = {
    ...workspace,
    async read(id) {
      const found = await workspace.read(id)
      note(id, found.rev, found.doc)
      return found
    },
    async save(id, doc, baseRev) {
      const result = await workspace.save(id, doc, baseRev)
      if (result.ok) note(id, result.rev, doc)
      else note(id, result.conflict.rev, result.conflict.doc)
      return result
    },
    async readRevision(id, rev) {
      const doc = await workspace.readRevision(id, rev)
      note(id, rev, doc)
      return doc
    },
  }

  return { workspace: noting as W, previews }
}
