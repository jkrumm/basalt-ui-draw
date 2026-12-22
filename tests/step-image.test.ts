import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import manifest from '../packages/basalt-ui-draw/package.json' with { type: 'json' }

test('the browser step image holds the browsers of the installed playwright-core', () => {
  const dockerfile = readFileSync(join(import.meta.dir, '../scripts/step.Dockerfile'), 'utf8')

  expect(dockerfile).toContain(`playwright:v${manifest.devDependencies['playwright-core']}-noble@sha256:`)
})
