import { describe, expect, test } from 'bun:test'
import { createMemoryWorkspace } from 'basalt-ui-draw/core'
import { SEEDED_KEY, seedIfFirstVisit } from '../src/lib/seed'

const memoryStorage = (initial: Record<string, string> = {}) => {
  const items = new Map(Object.entries(initial))
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  }
}

describe('seedIfFirstVisit', () => {
  test('seeds three drawings into an empty workspace', async () => {
    const workspace = createMemoryWorkspace()
    const storage = memoryStorage()

    await seedIfFirstVisit(workspace, storage)

    const { drawings } = await workspace.list()
    expect(drawings.map((entry) => entry.id)).toEqual([
      'Plan flow.excalidraw',
      'Rough sketch.excalidraw',
      'Service diagram.excalidraw',
    ])
    for (const { id } of drawings) {
      const { doc } = await workspace.read(id)
      expect(doc.elements.length).toBeGreaterThan(0)
      expect(doc.elements.length).toBeLessThanOrEqual(12)
    }
    expect(storage.items.get(SEEDED_KEY)).toBe('1')
  })

  test('seeds nothing when the flag is set', async () => {
    const workspace = createMemoryWorkspace()

    await seedIfFirstVisit(workspace, memoryStorage({ [SEEDED_KEY]: '1' }))

    expect((await workspace.list()).drawings).toEqual([])
  })

  test('seeds nothing when the workspace already holds a drawing', async () => {
    const workspace = createMemoryWorkspace()
    const storage = memoryStorage()
    await workspace.save(
      'mine.excalidraw',
      { type: 'excalidraw', version: 2, elements: [], appState: {}, files: {} },
      null,
    )

    await seedIfFirstVisit(workspace, storage)

    expect((await workspace.list()).drawings.map((entry) => entry.id)).toEqual(['mine.excalidraw'])
    expect(storage.items.has(SEEDED_KEY)).toBe(false)
  })
})
