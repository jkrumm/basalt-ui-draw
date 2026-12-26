import 'fake-indexeddb/auto'
import { expect, test } from 'bun:test'
import {
  WorkspaceError,
  revOf,
  serialiseDrawing,
  workspaceConformance,
} from '../../src/core/index.ts'
import type { DrawingFile, Workspace } from '../../src/core/index.ts'
import { createIdbWorkspace } from '../../src/browser/index.ts'
import type { IdbWorkspace } from '../../src/browser/index.ts'

const DAY_MS = 86_400_000

let counter = 0
const freshName = (): string => `draw-test-${(counter += 1)}`

function drawing(text: string): DrawingFile {
  return {
    type: 'excalidraw',
    version: 2,
    source: 'idb-test',
    elements: [
      {
        id: 'label',
        type: 'text',
        x: 0,
        y: 0,
        width: 100,
        height: 20,
        version: 1,
        versionNonce: 1,
        isDeleted: false,
        text,
      },
    ],
    appState: {},
    files: {},
  }
}

function expectOk(result: Awaited<ReturnType<Workspace['save']>>): string {
  if (!result.ok) throw new Error('expected ok, got a conflict')
  return result.rev
}

const cases = workspaceConformance(() => {
  const name = freshName()
  let offset = 0
  const open: IdbWorkspace[] = []
  const store = (): IdbWorkspace => {
    const made = createIdbWorkspace({ name, now: () => Date.now() + offset })
    open.push(made)
    return made
  }
  const workspace = store()
  let second: IdbWorkspace | undefined
  return {
    workspace,
    advanceDays: (n: number) => {
      offset += n * DAY_MS
    },
    outsideWrite: async (id, doc) => {
      second ??= store()
      const current = await second.read(id).catch(() => undefined)
      await second.save(id, doc, current?.rev ?? null)
    },
    cleanup: () => {
      for (const made of open) made.close()
    },
  }
})

for (const c of cases) test(c.name, c.run)

test('the meta row has no text key, and list reads no body', async () => {
  const name = freshName()
  const store = createIdbWorkspace({ name })
  expectOk(await store.save('a.excalidraw', drawing('a'), null))
  expectOk(await store.save('b/c.excalidraw', drawing('b'), null))
  await store.list()

  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const opening = indexedDB.open(name)
    opening.addEventListener('success', () => resolve(opening.result))
    opening.addEventListener('error', () => reject(opening.error))
  })
  expect(Array.from(db.objectStoreNames).toSorted()).toEqual([
    'folders',
    'meta',
    'revisions',
    'texts',
    'trash',
  ])
  const rows = await new Promise<Record<string, unknown>[]>((resolve, reject) => {
    const all = db.transaction('meta').objectStore('meta').getAll()
    all.addEventListener('success', () => resolve(all.result as Record<string, unknown>[]))
    all.addEventListener('error', () => reject(all.error))
  })
  db.close()
  store.close()
  expect(rows).toHaveLength(2)
  for (const row of rows) {
    expect(Object.keys(row).toSorted()).toEqual(['id', 'rev', 'size', 'updatedAt'])
    expect('text' in row).toBe(false)
  }
})

test('two stores on one name racing the same save give one success and one conflict', async () => {
  const name = freshName()
  const first = createIdbWorkspace({ name })
  const second = createIdbWorkspace({ name })
  const base = expectOk(await first.save('r.excalidraw', drawing('base'), null))
  const results = await Promise.all([
    first.save('r.excalidraw', drawing('one'), base),
    second.save('r.excalidraw', drawing('two'), base),
  ])
  expect(results.filter((result) => result.ok)).toHaveLength(1)
  expect(results.filter((result) => !result.ok)).toHaveLength(1)
  const stored = await second.read('r.excalidraw')
  const winner = results[0]?.ok ? 'one' : 'two'
  expect(serialiseDrawing(stored.doc)).toBe(serialiseDrawing(drawing(winner)))
  first.close()
  second.close()
})

test('a document whose serialised text is 6 MB saves and reads back', async () => {
  const store = createIdbWorkspace({ name: freshName() })
  const doc = drawing('x'.repeat(6 * 1024 * 1024))
  const rev = expectOk(await store.save('big.excalidraw', doc, null))
  expect(rev).toBe(await revOf(serialiseDrawing(doc)))
  const listed = (await store.list()).drawings[0]
  expect(listed?.size).toBeGreaterThan(6 * 1024 * 1024)
  const stored = await store.read('big.excalidraw')
  expect(stored.rev).toBe(rev)
  expect(serialiseDrawing(stored.doc)).toBe(serialiseDrawing(doc))
  store.close()
})

test('history keeps at most historyLimit snapshots and survives the trash', async () => {
  const store = createIdbWorkspace({ name: freshName(), historyLimit: 2 })
  let rev = expectOk(await store.save('h.excalidraw', drawing('0'), null))
  const revs = [rev]
  for (const label of ['1', '2', '3']) {
    rev = expectOk(await store.save('h.excalidraw', drawing(label), rev))
    revs.push(rev)
  }
  const expected = [revs[3]!, revs[2]!, revs[1]!]
  expect((await store.history('h.excalidraw')).map((entry) => entry.rev)).toEqual(expected)
  await store.trash('h.excalidraw')
  await store.restore('h.excalidraw')
  expect((await store.history('h.excalidraw')).map((entry) => entry.rev)).toEqual(expected)
  store.close()
})

test('saving back an earlier content does not list it twice in the history', async () => {
  const store = createIdbWorkspace({ name: freshName() })
  const a = expectOk(await store.save('a.excalidraw', drawing('a'), null))
  const b = expectOk(await store.save('a.excalidraw', drawing('b'), a))
  expectOk(await store.save('a.excalidraw', drawing('a'), b))
  expect((await store.history('a.excalidraw')).map((entry) => entry.rev)).toEqual([a, b])
  store.close()
})

test('a failed open is not kept: the next call opens again', async () => {
  let failures = 1
  const flaky = {
    open(name: string, version?: number) {
      if (failures > 0) {
        failures -= 1
        throw new DOMException('blocked', 'SecurityError')
      }
      return indexedDB.open(name, version)
    },
  } as IDBFactory
  const store = createIdbWorkspace({ name: freshName(), indexedDB: flaky })
  await expect(store.list()).rejects.toThrow('blocked')
  expect((await store.list()).drawings).toEqual([])
  store.close()
})

test('a versionchange closes the connection and the next call opens again', async () => {
  const name = freshName()
  const store = createIdbWorkspace({ name })
  expectOk(await store.save('a.excalidraw', drawing('a'), null))
  // a deletion waits for every open connection, as a later schema version does
  await new Promise<void>((resolve, reject) => {
    const deleting = indexedDB.deleteDatabase(name)
    deleting.addEventListener('success', () => resolve())
    deleting.addEventListener('blocked', () => reject(new Error('a connection stayed open')))
  })
  expect((await store.list()).drawings).toEqual([])
  store.close()
})

test('a QuotaExceededError of a write is a WorkspaceError("quota")', async () => {
  const real = indexedDB
  const quota = new DOMException('full', 'QuotaExceededError')
  const failing = new Proxy(real, {
    get(target, property) {
      if (property !== 'open') return Reflect.get(target, property).bind(target)
      return (name: string, version?: number) => {
        const opening = target.open(name, version)
        return new Proxy(opening, {
          get(request, key) {
            const value: unknown = Reflect.get(request, key, request)
            if (key !== 'result' || value === null || typeof value !== 'object') {
              return typeof value === 'function' ? value.bind(request) : value
            }
            return new Proxy(value as IDBDatabase, {
              get(db, member) {
                const inner: unknown = Reflect.get(db, member, db)
                if (member !== 'transaction') {
                  return typeof inner === 'function' ? inner.bind(db) : inner
                }
                return (...args: Parameters<IDBDatabase['transaction']>) => {
                  const tx = db.transaction(...args)
                  return new Proxy(tx, {
                    get(t, k) {
                      const v: unknown = Reflect.get(t, k, t)
                      if (k !== 'objectStore') return typeof v === 'function' ? v.bind(t) : v
                      return (storeName: string) => {
                        const store = t.objectStore(storeName)
                        return new Proxy(store, {
                          get(s, m) {
                            if (m === 'put' && storeName === 'texts') {
                              return () => {
                                throw quota
                              }
                            }
                            const x: unknown = Reflect.get(s, m, s)
                            return typeof x === 'function' ? x.bind(s) : x
                          },
                        })
                      }
                    },
                    set(t, k, v) {
                      return Reflect.set(t, k, v, t)
                    },
                  })
                }
              },
            })
          },
          set(request, key, value) {
            return Reflect.set(request, key, value, request)
          },
        })
      }
    },
  })
  const store = createIdbWorkspace({ name: freshName(), indexedDB: failing })
  let error: unknown
  try {
    await store.save('q.excalidraw', drawing('q'), null)
  } catch (caught) {
    error = caught
  }
  expect(error).toBeInstanceOf(WorkspaceError)
  expect((error as WorkspaceError).code).toBe('quota')
  expect((await store.list()).drawings).toEqual([])
  store.close()
})

test('a channel the browser refuses to make leaves the store working on its own watchers', async () => {
  class RefusedChannel {
    constructor() {
      throw new DOMException('blocked', 'SecurityError')
    }
  }
  const store = createIdbWorkspace({
    name: freshName(),
    BroadcastChannel: RefusedChannel as unknown as typeof BroadcastChannel,
  })
  expectOk(await store.save('a.excalidraw', drawing('a'), null))
  expect((await store.list()).drawings).toHaveLength(1)
  store.close()
})
