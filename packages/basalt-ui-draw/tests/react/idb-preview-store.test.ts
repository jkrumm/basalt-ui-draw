import '../setup/dom.ts'
import 'fake-indexeddb/auto'
import { describe, expect, test } from 'bun:test'
import { createIdbPreviewStore } from '../../src/browser/index.ts'
import { createMemoryWorkspace } from '../../src/core/index.ts'
import type { PreviewStore } from '../../src/react/draw-context.ts'
import { drawStoredPreview } from '../../src/react/save/preview.ts'
import type { PreviewEngine } from '../../src/react/save/preview.ts'

let counter = 0
const fresh = () => createIdbPreviewStore({ name: `previews-test-${(counter += 1)}` })

const png = () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })
const URL_OF_PNG = 'data:image/png;base64,iVBORw=='

describe('createIdbPreviewStore', () => {
  test('a stored preview reads back by id and rev', async () => {
    const store: PreviewStore = fresh()

    await store.put('a.excalidraw', 'r1', png(), 2)

    expect(await store.get('a.excalidraw', 'r1')).toEqual({ url: URL_OF_PNG, format: 2 })
    expect(await store.get('a.excalidraw', 'r2')).toBeUndefined()
  })

  test('keeps the newest rev of a drawing alone, and finds it under a new name', async () => {
    const store = fresh()

    await store.put('a.excalidraw', 'r1', png(), 2)
    await store.put('a.excalidraw', 'r2', png(), 2)

    expect(await store.get('a.excalidraw', 'r1')).toBeUndefined()
    expect(await store.get('moved/a.excalidraw', 'r2')).toEqual({ url: URL_OF_PNG, format: 2 })
  })

  test('opens again after the database was deleted under it', async () => {
    const name = `previews-test-${(counter += 1)}`
    const store = createIdbPreviewStore({ name })
    await store.put('a.excalidraw', 'r1', png(), 2)
    await new Promise((resolve) => {
      indexedDB.deleteDatabase(name).addEventListener('success', resolve)
    })

    await store.put('a.excalidraw', 'r2', png(), 2)

    expect(await store.get('a.excalidraw', 'r2')).toEqual({ url: URL_OF_PNG, format: 2 })
  })

  test('tells a listener of each new image until it leaves', async () => {
    const store = fresh()
    let told = 0
    const leave = store.subscribe(() => (told += 1))

    await store.put('a.excalidraw', 'r1', png(), 2)
    leave()
    await store.put('a.excalidraw', 'r2', png(), 2)

    expect(told).toBe(1)
  })
})

describe('drawStoredPreview', () => {
  const drawing = { type: 'excalidraw', version: 2, elements: [], appState: {}, files: {} } as const

  test('draws a missing preview once, loading the editor only then', async () => {
    const workspace = createMemoryWorkspace()
    await workspace.save('a.excalidraw', { ...drawing, elements: [] }, null)
    const previews = fresh()
    let loads = 0
    const engine = async () => {
      loads += 1
      return { exportScene: async () => png() } as unknown as PreviewEngine
    }
    const options = { workspace, id: 'a.excalidraw', previews, engine }

    expect(await drawStoredPreview(options)).toBe(true)
    expect(await drawStoredPreview(options)).toBe(true)

    expect(loads).toBe(1)
    const { rev } = await workspace.read('a.excalidraw')
    expect(await previews.get('a.excalidraw', rev)).toEqual({ url: URL_OF_PNG, format: 2 })
  })

  test('a drawing that is not there or an editor that does not load stores nothing', async () => {
    const workspace = createMemoryWorkspace()
    await workspace.save('a.excalidraw', { ...drawing, elements: [] }, null)
    const engine = () => Promise.reject(new Error('offline'))
    const previews = fresh()

    expect(await drawStoredPreview({ workspace, id: 'none.excalidraw', previews, engine })).toBe(
      false,
    )
    expect(await drawStoredPreview({ workspace, id: 'a.excalidraw', previews, engine })).toBe(false)
  })
})
