import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Elysia } from 'elysia'
import { createMemoryPreviewStore, createMemoryWorkspace } from '../../src/core/index.ts'
import type { DrawingFile } from '../../src/core/index.ts'
import { drawRoutes } from '../../src/elysia/index.ts'
import { createHttpWorkspace, withHttpPreviews } from '../../src/http/index.ts'
import type { FetchLike } from '../../src/http/index.ts'
import type { PreviewStore as ReactPreviewStore } from '../../src/react/draw-context.ts'

const ID = 'a/b.excalidraw'
const MINIMAL = JSON.parse(
  readFileSync(join(import.meta.dir, '../fixtures/minimal.excalidraw'), 'utf8'),
) as DrawingFile
const PNG = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })
const DATA_URL = 'data:image/png;base64,iVBORw=='

function setup() {
  const workspace = createMemoryWorkspace()
  const previews = createMemoryPreviewStore()
  const app = new Elysia().use(
    drawRoutes({ workspaceFor: () => workspace, previewsFor: () => previews }),
  )
  const requests: Request[] = []
  const fetch: FetchLike = (input, init) => {
    const request = new Request(input, init)
    requests.push(request)
    return app.handle(request)
  }
  const options = { baseUrl: 'http://draw.test', fetch, headers: { authorization: 'Bearer t' } }
  const client = () => withHttpPreviews(createHttpWorkspace(options), options)
  const reads = () =>
    requests.filter(
      (request) => request.method === 'GET' && new URL(request.url).pathname === '/api/drawing',
    ).length
  return { workspace, client, requests, reads }
}

describe('withHttpPreviews', () => {
  test.each([1, 2] as const)('a saved rev keeps format %i through put and get', async (format) => {
    const { client, requests, reads } = setup()
    const { workspace, previews } = client()
    const saved = await workspace.save(ID, MINIMAL, null)
    if (!saved.ok) throw new Error('not saved')
    const store: ReactPreviewStore = previews

    await store.put(ID, saved.rev, PNG, format)

    expect(await store.get(ID, saved.rev)).toEqual({ url: DATA_URL, format })
    expect(reads()).toBe(0)
    expect(requests.at(-1)?.headers.get('authorization')).toBe('Bearer t')
  })

  test('a rev this client never saw is read once', async () => {
    const { workspace: server, client, reads } = setup()
    const saved = await server.save(ID, MINIMAL, null)
    if (!saved.ok) throw new Error('not saved')
    const { previews } = client()

    expect(await previews.get(ID, saved.rev)).toBeUndefined()
    await previews.put(ID, saved.rev, PNG, 2)
    expect(await previews.get(ID, saved.rev)).toEqual({ url: DATA_URL, format: 2 })
    expect(reads()).toBe(1)
  })

  test('a rev the drawing has moved past has no preview', async () => {
    const { workspace: server, client } = setup()
    await server.save(ID, MINIMAL, null)
    const { previews } = client()

    expect(await previews.get(ID, 'gone')).toBeUndefined()
    await expect(previews.put(ID, 'gone', PNG, 2)).rejects.toThrow('no longer current')
  })
})
