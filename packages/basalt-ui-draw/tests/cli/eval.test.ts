import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseDrawing } from '../../src/core/index.js'
import { tempFolder } from './run.js'

const PACKAGE = resolve(import.meta.dir, '../..')
const SCRIPT = join(PACKAGE, 'scripts/eval.ts')

interface Task {
  id: string
  seed: string | null
  criteria: string[]
}

const tasks = JSON.parse(readFileSync(join(PACKAGE, 'docs/eval/tasks.json'), 'utf8')) as Task[]

function run(...args: string[]): { exit: number; lines: string[] } {
  const child = Bun.spawnSync([process.execPath, SCRIPT, ...args])
  return { exit: child.exitCode ?? -1, lines: child.stdout.toString().trim().split('\n') }
}

describe('the drawing eval', () => {
  const folder = tempFolder()

  test('lists ten tasks with 3 to 5 criteria each', () => {
    expect(run('--list').lines).toEqual(tasks.map((task) => task.id))
    expect(tasks).toHaveLength(10)
    for (const { criteria } of tasks) {
      expect(criteria.length).toBeGreaterThanOrEqual(3)
      expect(criteria.length).toBeLessThanOrEqual(5)
    }
  })

  test('prepares each seed as a drawing that parses, once', () => {
    expect(run('--prepare', folder.root).exit).toBe(0)
    for (const { id, seed } of tasks) {
      expect(existsSync(join(folder.root, id))).toBe(true)
      if (seed === null) continue
      const file = seed === 'folder' ? 'billing.excalidraw' : seed
      expect(parseDrawing(readFileSync(join(folder.root, id, file), 'utf8')).ok).toBe(true)
    }
    expect(run('--prepare', folder.root).exit).not.toBe(0)
  })

  test('fails every task whose files are missing', () => {
    const { lines } = run('--score', folder.root)
    expect(lines.filter((line) => /^\| t\d\d \| missing \| missing \|/.test(line))).toHaveLength(10)
    expect(lines.at(-1)).toBe('Result: 0 of 10')
  })
})
