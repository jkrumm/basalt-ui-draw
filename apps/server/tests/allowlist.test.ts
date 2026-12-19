import { expect, test } from 'bun:test'
import { createAllowlist } from '../src/auth/service.ts'

test('a listed login passes in any letter case', () => {
  const isAllowed = createAllowlist('allowlist', ['Octo-Cat'])
  expect(['octo-cat', 'OCTO-CAT', 'Octo-Cat'].map(isAllowed)).toEqual([true, true, true])
})

test('an unlisted login is refused', () => {
  const isAllowed = createAllowlist('allowlist', ['octo-cat'])
  expect(['octocat', 'octo-cat2', ''].map(isAllowed)).toEqual([false, false, false])
})

test('open mode admits all', () => {
  expect(createAllowlist('open', [])('anyone')).toBe(true)
})

test('an empty list admits nobody', () => {
  expect(createAllowlist('allowlist', [])('anyone')).toBe(false)
})
