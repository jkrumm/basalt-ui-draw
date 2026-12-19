import { test } from 'bun:test'
import { createMemoryWorkspace, workspaceConformance } from '../../src/core/index.ts'

const DAY_MS = 86_400_000

const cases = workspaceConformance(() => {
  let offset = 0
  return {
    workspace: createMemoryWorkspace({ now: () => Date.now() + offset }),
    advanceDays: (n: number) => {
      offset += n * DAY_MS
    },
  }
})

for (const c of cases) test(c.name, c.run)
