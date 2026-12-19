import { createMemoryWorkspace } from '../../src/core/index.js'
import type { DrawingFile, Workspace } from '../../src/core/index.js'
import type { StorageLike } from 'basalt-ui'

export const doc = (): DrawingFile => ({
  type: 'excalidraw',
  version: 2,
  elements: [],
  appState: {},
  files: {},
})

export interface Spied {
  workspace: Workspace
  /** Every call, as `method(arg, ...)`. */
  calls: string[]
}

/** A memory workspace that writes down each method called on it. */
export function spied(inner: Workspace = createMemoryWorkspace()): Spied {
  const calls: string[] = []
  const workspace = new Proxy(inner, {
    get(target, name, receiver) {
      const value: unknown = Reflect.get(target, name, receiver)
      if (typeof value !== 'function') return value
      return (...args: unknown[]) => {
        calls.push(`${String(name)}(${args.filter((a) => typeof a === 'string').join(', ')})`)
        return (value as (...a: unknown[]) => unknown).apply(target, args)
      }
    },
  })
  return { workspace, calls }
}

export async function seed(workspace: Workspace, ids: readonly string[]): Promise<void> {
  for (const id of ids) await workspace.save(id, doc(), null)
}

/** One storage for the whole test file: basalt-ui keeps a tree's state per key, so the first one wins. */
export function memoryStorage(): StorageLike & { clear(): void } {
  const map = new Map<string, string>()
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
    clear: () => map.clear(),
  }
}

/**
 * The one storage every React test shares: basalt-ui keeps a tree's state per key for the whole process,
 * and `bun test` loads all files into one, so the storage first given for `draw` is the one for good.
 */
export const storage = memoryStorage()
