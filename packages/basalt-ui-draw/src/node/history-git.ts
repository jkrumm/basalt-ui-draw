// The commits of a drawing as a source of history: `git log` over its path, and `git show` for a commit's version.
// Git runs as a child process with an argument array, never through a shell, and never takes an optional lock, so
// reading history cannot make a concurrent `git commit` fail. Anything git cannot answer is an empty history.

import { execFile } from 'node:child_process'
import { WorkspaceError, parseDrawing } from '../core/index.js'
import type { DrawingFile, DrawingId, RevisionEntry } from '../core/index.js'
import type { HistorySource } from './snapshot.js'
import { gitEnvironment } from './state-dir.js'

const SHA_RE = /^[0-9a-f]{40}$/
const GIT_TIMEOUT_MS = 10_000
/** A drawing with embedded images is large; `git show` must not stop at execFile's 1 MiB default. */
const MAX_BYTES = 512 * 1024 * 1024

function run(root: string, args: string[], input?: string): Promise<string | null> {
  const env = { ...gitEnvironment(), GIT_OPTIONAL_LOCKS: '0' }
  return new Promise((done) => {
    const child = execFile(
      'git',
      ['-C', root, ...args],
      { env, timeout: GIT_TIMEOUT_MS, maxBuffer: MAX_BYTES, encoding: 'utf8' },
      (error, stdout) => done(error === null ? stdout : null),
    )
    if (input !== undefined) {
      // A git that ended early closes the pipe; its exit code already says so.
      child.stdin?.on('error', () => undefined)
      child.stdin?.end(input)
    }
  })
}

/**
 * The commits that touched a drawing, newest first: `rev` is the 40-hex commit sha, `at` its committer date. A
 * commit that deleted the file is left out, since it holds no version to read. `root` is the folder of drawings,
 * inside a work tree; the path is taken relative to it, so a folder below the repository's top works too.
 */
export function gitHistorySource(root: string): HistorySource {
  const pathOf = (id: DrawingId): string => `./${id}`
  /** `git log` reads a pathspec as a glob; an id may hold `*`, `?` or `[`. */
  const literal = (id: DrawingId): string => `:(literal)${pathOf(id)}`

  return {
    async list(id, limit): Promise<RevisionEntry[]> {
      if (limit < 1) return []
      const log = await run(root, [
        'log',
        `--max-count=${Math.floor(limit)}`,
        '--format=%H%x09%cI',
        '--',
        literal(id),
      ])
      if (log === null) return []
      const commits = log
        .split('\n')
        .map((line) => line.split('\t'))
        .filter((parts): parts is [string, string] => {
          const [sha, at] = parts
          return (
            parts.length === 2 && SHA_RE.test(sha ?? '') && Number.isFinite(Date.parse(at ?? ''))
          )
        })
      if (commits.length === 0) return []
      // One process sizes every version: one line in per commit, one line out in the same order.
      const checked = await run(
        root,
        ['cat-file', '--batch-check=%(objectsize)'],
        commits.map(([sha]) => `${sha}:${pathOf(id)}\n`).join(''),
      )
      if (checked === null) return []
      const sizes = checked.split('\n')
      // A commit that deleted the file answers `<name> missing`, which is no number.
      return commits.flatMap(([sha, at], index) => {
        const bytes = Number(sizes[index] || Number.NaN)
        return Number.isInteger(bytes)
          ? [{ rev: sha, at: new Date(at).toISOString(), size: bytes }]
          : []
      })
    },

    async read(id, rev): Promise<DrawingFile | null> {
      if (!SHA_RE.test(rev)) return null
      const text = await run(root, ['show', `${rev}:${pathOf(id)}`])
      if (text === null) return null
      const parsed = parseDrawing(text)
      if (!parsed.ok)
        throw new WorkspaceError('invalid-file', `the commit ${rev} of ${id} does not parse`)
      return parsed.doc
    },
  }
}
