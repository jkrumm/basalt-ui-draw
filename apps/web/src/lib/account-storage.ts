/**
 * Where a signed-in user's tabs, recents and tree state live in this browser: the keys that name drawings, under the
 * account's id, so the next visitor of this browser is shown none of them. Editor settings and the library stay shared.
 */
import type { StorageLike } from 'basalt-ui'

const DRAWING_KEYS = ['basalt:draw:tabs', 'basalt:draw:recent', 'basalt:tree:draw']

export function accountStorage(userId: string, storage: Storage): StorageLike {
  const suffix = `@${userId}`
  const keyOf = (key: string) => (DRAWING_KEYS.includes(key) ? `${key}${suffix}` : key)
  return {
    getItem: (key) => storage.getItem(keyOf(key)),
    setItem: (key, value) => storage.setItem(keyOf(key), value),
    removeItem: (key) => storage.removeItem(keyOf(key)),
    subscribe(onChange) {
      const changed = (event: StorageEvent) => {
        if (event.key === null) return onChange(null)
        if (event.key.endsWith(suffix)) return onChange(event.key.slice(0, -suffix.length))
        if (!DRAWING_KEYS.includes(event.key)) onChange(event.key)
      }
      window.addEventListener('storage', changed)
      return () => window.removeEventListener('storage', changed)
    },
  }
}
