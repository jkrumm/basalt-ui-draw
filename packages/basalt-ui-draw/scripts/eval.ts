// The agent drawing tasks of docs/eval: `--list` them, `--prepare <run-dir>` their seeds, `--score <run-dir>`
// what the authors and the reviewers left there. A task passes when `check` exits 0 and its review says pass.

import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

interface Task {
  id: string
  seed: string | null
}

interface Review {
  pass: boolean
  failed: string[]
}

const PACKAGE = resolve(import.meta.dirname, '..')
const EVAL = join(PACKAGE, 'docs', 'eval')
const CLI = join(PACKAGE, 'src', 'cli', 'index.ts')
const USAGE = 'usage: bun scripts/eval.ts --list | --prepare <run-dir> | --score <run-dir>'

const tasks = JSON.parse(readFileSync(join(EVAL, 'tasks.json'), 'utf8')) as Task[]

function print(line: string): void {
  process.stdout.write(`${line}\n`)
}

function prepare(runDir: string): void {
  for (const { id, seed } of tasks) {
    const folder = join(runDir, id)
    // A second run into the same folder would score the first run's files.
    if (existsSync(folder)) throw new Error(`${folder} exists: prepare into an empty run folder`)
    mkdirSync(folder, { recursive: true })
    if (seed === null) continue
    const from = join(EVAL, 'fixtures', seed)
    cpSync(from, seed.endsWith('.excalidraw') ? join(folder, seed) : folder, { recursive: true })
  }
}

/** The exit code of one CLI call; `explain` passes its error line on. */
function cli(folder: string, args: string[], explain = false): number {
  const ran = spawnSync(process.execPath, [CLI, '--root', folder, ...args], { stdio: 'pipe' })
  if (ran.status === null) throw new Error(`the CLI did not finish: ${args.join(' ')}`)
  if (explain && ran.status !== 0) process.stderr.write(ran.stderr)
  return ran.status
}

function reviewOf(path: string): Review | null {
  if (!existsSync(path)) return null
  try {
    const review = JSON.parse(readFileSync(path, 'utf8')) as Partial<Review>
    const { pass, failed } = review
    if (typeof pass !== 'boolean' || !Array.isArray(failed)) return null
    return { pass, failed: failed.map(String) }
  } catch {
    return null
  }
}

interface Row {
  passed: boolean
  line: string
}

function score(runDir: string, id: string): Row {
  const folder = join(runDir, id)
  let check = 'missing'
  let review: Review | null = null
  if (existsSync(join(folder, 'out.excalidraw'))) {
    check = String(cli(folder, ['check', 'out.excalidraw']))
    const picture = join(folder, 'out.png')
    // A picture of an older out.excalidraw must not be what the reviewer reads.
    rmSync(picture, { force: true })
    // Without a picture there is nothing a review can have seen.
    if (cli(folder, ['render', 'out.excalidraw', '--out', picture], true) === 0) {
      review = reviewOf(join(folder, 'review.json'))
    }
  }
  const verdict = review === null ? 'missing' : review.pass ? 'pass' : 'fail'
  const failed = (review?.failed ?? []).join('; ').replace(/\s+/g, ' ').replaceAll('|', '\\|')
  return {
    passed: check === '0' && review?.pass === true,
    line: `| ${id} | ${check} | ${verdict} | ${failed || '-'} |`,
  }
}

const [mode, runDir] = process.argv.slice(2)
if (mode === '--list') {
  for (const { id } of tasks) print(id)
} else if (mode === '--prepare' && runDir !== undefined) {
  prepare(resolve(runDir))
} else if (mode === '--score' && runDir !== undefined) {
  print('| task | check exit | review | failed criteria |')
  print('|-|-|-|-|')
  let passed = 0
  for (const { id } of tasks) {
    const row = score(resolve(runDir), id)
    if (row.passed) passed += 1
    print(row.line)
  }
  print(`Result: ${passed} of ${tasks.length}`)
} else {
  process.stderr.write(`${USAGE}\n`)
  process.exitCode = 2
}
