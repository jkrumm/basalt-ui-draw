import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const dir = join(root, '.changes/unreleased')
const config = Bun.YAML.parse(readFileSync(join(root, '.changie.yaml'), 'utf8')) as {
  projects: { key: string }[]
  kinds: { label: string }[]
}
const projects: unknown[] = config.projects.map((project) => project.key)
const kinds: unknown[] = config.kinds.map((kind) => kind.label)

// A release reads every fragment: one that is no YAML would stop it after the merge.
test('every changie fragment parses and names a known package, a known kind and a body', () => {
  const wrong = readdirSync(dir)
    .filter((name) => name.endsWith('.yaml'))
    .filter((name) => {
      try {
        const fragment = Bun.YAML.parse(readFileSync(join(dir, name), 'utf8')) as Record<
          string,
          unknown
        >
        return !(
          projects.includes(fragment['project']) &&
          kinds.includes(fragment['kind']) &&
          typeof fragment['body'] === 'string'
        )
      } catch {
        return true
      }
    })
  expect(wrong).toEqual([])
})
