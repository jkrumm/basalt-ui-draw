import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp, readdir, rm, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFsWorkspace, createFsPreviewStore } from '../../src/node/index.ts'
import { sceneHash } from '../../src/core/index.ts'
import type { DrawingFile, PreviewType } from '../../src/core/index.ts'

const temporary: string[] = []

async function folder(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'draw-preview-'))
  temporary.push(path)
  return path
}

afterEach(async () => {
  for (const path of temporary.splice(0)) await rm(path, { recursive: true, force: true })
})

const PNG = new Uint8Array([137, 80, 78, 71, 1, 2, 3])
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')
const ID = 'a.excalidraw'

function scene(index: number): string {
  return index.toString(16).padStart(14, '0')
}

describe('the file preview store', () => {
  test('a put is read back with its bytes and type', async () => {
    const store = createFsPreviewStore({ stateDir: await folder() })
    await store.put(ID, scene(1), 'image/png', PNG)
    await store.put(ID, scene(2), 'image/svg+xml', SVG)

    expect(await store.get(ID, scene(1))).toEqual({ type: 'image/png', bytes: PNG })
    expect(await store.get(ID, scene(2))).toEqual({ type: 'image/svg+xml', bytes: SVG })
  })

  test('an unknown scene is null, and a scene has one picture', async () => {
    const store = createFsPreviewStore({ stateDir: await folder() })
    expect(await store.get(ID, scene(9))).toBeNull()
    expect(await store.get(ID, '../../etc/passwd')).toBeNull()

    await store.put(ID, scene(1), 'image/png', PNG)
    await store.put(ID, scene(1), 'image/svg+xml', SVG)
    expect(await store.get(ID, scene(1))).toEqual({ type: 'image/svg+xml', bytes: SVG })
  })

  test('a bad scene, a bad type and a bad id throw', async () => {
    const stateDir = await folder()
    const store = createFsPreviewStore({ stateDir })
    for (const bad of [
      '',
      'abc',
      'G'.repeat(14),
      '../'.padEnd(14, 'a'),
      scene(1).toUpperCase() + 'a',
    ]) {
      await expect(store.put(ID, bad, 'image/png', PNG)).rejects.toThrow()
    }
    await expect(store.put(ID, scene(1), 'image/gif' as PreviewType, PNG)).rejects.toThrow()
    await expect(store.put('../x', scene(1), 'image/png', PNG)).rejects.toMatchObject({
      code: 'invalid-id',
    })
    await expect(store.get('nope', scene(1))).rejects.toMatchObject({ code: 'invalid-id' })
    expect(await readdir(stateDir)).toEqual([])
    expect(() => createFsPreviewStore({ stateDir, keep: 0 })).toThrow()
  })

  test('with keep 3, five puts leave the three newest', async () => {
    const stateDir = await folder()
    const store = createFsPreviewStore({ stateDir, keep: 3 })
    for (const index of [1, 2, 3, 4, 5]) {
      await store.put(ID, scene(index), 'image/png', PNG)
      // The mtime ranks the previews; a put in the same millisecond must not be a tie.
      const at = new Date(1_700_000_000_000 + index * 1000)
      await utimes(join(stateDir, 'previews', `${scene(index)}.png`), at, at)
    }

    expect((await readdir(join(stateDir, 'previews'))).toSorted()).toEqual(
      [3, 4, 5].map((index) => `${scene(index)}.png`),
    )
    expect(await store.get(ID, scene(1))).toBeNull()
    expect(await store.get(ID, scene(5))).not.toBeNull()
  })

  test('the preview just put survives a prune even when its mtime is the oldest', async () => {
    const stateDir = await folder()
    const store = createFsPreviewStore({ stateDir, keep: 1 })
    await store.put(ID, scene(1), 'image/png', PNG)
    const future = new Date(Date.now() + 86_400_000)
    await utimes(join(stateDir, 'previews', `${scene(1)}.png`), future, future)
    await store.put(ID, scene(2), 'image/png', PNG)

    expect(await store.get(ID, scene(2))).not.toBeNull()
  })

  test('a drawing moved by Workspace.move still finds its preview by the same scene', async () => {
    const root = await folder()
    const stateDir = await folder()
    const workspace = createFsWorkspace({ root, stateDir })
    try {
      const doc: DrawingFile = {
        type: 'excalidraw',
        version: 2,
        source: 'fs-preview.test',
        elements: [
          {
            id: 'e',
            type: 'rectangle',
            x: 0,
            y: 0,
            width: 10,
            height: 10,
            version: 3,
            versionNonce: 7,
            isDeleted: false,
          },
        ],
        appState: {},
        files: {},
      }
      const store = createFsPreviewStore({ stateDir })
      expect((await workspace.save(ID, doc, null)).ok).toBe(true)
      await store.put(ID, sceneHash(doc), 'image/png', PNG)

      await workspace.move(ID, 'sub/b.excalidraw')
      const moved = await workspace.read('sub/b.excalidraw')
      expect(await store.get('sub/b.excalidraw', sceneHash(moved.doc))).toEqual({
        type: 'image/png',
        bytes: PNG,
      })
    } finally {
      workspace.close()
    }
  })
})

describe('the format of a preview', () => {
  test('a scene keeps one file, named by its format', async () => {
    const stateDir = await folder()
    const store = createFsPreviewStore({ stateDir })
    const files = () => readdir(join(stateDir, 'previews'))

    await store.put(ID, scene(1), 'image/png', PNG, 2)
    expect(await files()).toEqual([`${scene(1)}.f2.png`])
    expect((await store.get(ID, scene(1)))?.format).toBe(2)

    await store.put(ID, scene(1), 'image/png', PNG)
    expect(await files()).toEqual([`${scene(1)}.png`])
    expect((await store.get(ID, scene(1)))?.format).toBeUndefined()
  })

  test('prune counts both names', async () => {
    const stateDir = await folder()
    const store = createFsPreviewStore({ stateDir, keep: 1 })

    await store.put(ID, scene(1), 'image/png', PNG, 2)
    await store.put(ID, scene(2), 'image/png', PNG)
    expect(await readdir(join(stateDir, 'previews'))).toEqual([`${scene(2)}.png`])
    await store.put(ID, scene(3), 'image/png', PNG, 2)
    expect(await readdir(join(stateDir, 'previews'))).toEqual([`${scene(3)}.f2.png`])
  })
})
