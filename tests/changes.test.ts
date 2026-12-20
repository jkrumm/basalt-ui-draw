import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = join(import.meta.dirname, '..', '.changes/unreleased')

// A release reads every fragment: one that is no YAML would stop it after the merge.
test('every changie fragment parses and names a package, a kind and a body', () => {
  const wrong = readdirSync(dir)
    .filter((name) => name.endsWith('.yaml'))
    .filter((name) => {
      try {
        const fragment = Bun.YAML.parse(readFileSync(join(dir, name), 'utf8')) as Record<
          string,
          unknown
        >
        return !['project', 'kind', 'body'].every((key) => typeof fragment[key] === 'string')
      } catch {
        return true
      }
    })
  expect(wrong).toEqual([])
})
