import { expect, test } from 'bun:test'
import { accountStorage } from '../src/lib/account-storage'

test('an account keeps its drawing keys to itself and shares the rest', () => {
  const values = new Map<string, string>([['basalt:draw:tabs', 'anonymous']])
  const browser = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  } as Storage
  const storage = accountStorage('u1', browser)

  expect(storage.getItem('basalt:draw:tabs')).toBeNull()
  storage.setItem('basalt:draw:tabs', 'account')
  storage.setItem('basalt:draw:recent', 'account')
  storage.setItem('basalt:draw:settings', 'device')

  expect(values.get('basalt:draw:tabs')).toBe('anonymous')
  expect(values.get('basalt:draw:recent')).toBeUndefined()
  expect(values.get('basalt:draw:settings')).toBe('device')
  expect(storage.getItem('basalt:draw:tabs')).toBe('account')
})
