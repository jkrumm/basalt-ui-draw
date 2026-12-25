import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serialiseDrawing, workspaceConformance } from '../../src/core/index.ts'
import type { DrawingFile } from '../../src/core/index.ts'
import { createFsWorkspace, gitHistorySource } from '../../src/node/index.ts'
import type { FsWorkspace } from '../../src/node/index.ts'

const DAY_MS = 86_400_000
const IDENTITY = {
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
}

function drawing(label: string): DrawingFile {
  return {
    type: 'excalidraw',
    version: 2,
    source: 'fs-git.test',
    elements: [
      {
        id: 'label',
        type: 'text',
        x: 0,
        y: 0,
        width: 100,
        height: 20,
        version: 1,
        versionNonce: 1,
        isDeleted: false,
        text: label,
      },
    ],
    appState: {},
    files: {},
  }
}

const temporary: string[] = []
const opened: FsWorkspace[] = []
const saved: Record<string, string | undefined> = {}

async function folder(prefix: string): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), prefix))
  temporary.push(path)
  return path
}

function git(root: string, date: string | null, ...args: string[]): string {
  const env: NodeJS.ProcessEnv = { ...process.env, ...IDENTITY }
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[name]
  if (date !== null) {
    env['GIT_AUTHOR_DATE'] = date
    env['GIT_COMMITTER_DATE'] = date
  }
  return execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], {
    cwd: root,
    env,
    encoding: 'utf8',
  })
}

async function repository(): Promise<string> {
  const root = await folder('draw-git-')
  git(root, null, 'init', '--quiet')
  return root
}

function open(options: Parameters<typeof createFsWorkspace>[0]): FsWorkspace {
  const workspace = createFsWorkspace(options)
  opened.push(workspace)
  return workspace
}

beforeEach(async () => {
  for (const name of ['XDG_STATE_HOME', ...Object.keys(IDENTITY)]) saved[name] = process.env[name]
  Object.assign(process.env, IDENTITY, { XDG_STATE_HOME: await folder('draw-xdg-') })
})

afterEach(async () => {
  for (const workspace of opened.splice(0)) workspace.close()
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  for (const path of temporary.splice(0)) await rm(path, { recursive: true, force: true })
})

describe('the commits of a drawing in a git folder', () => {
  test('history lists the file, the snapshots and the commits, newest first', async () => {
    const root = await repository()
    const workspace = open({ root })
    const id = 'a.excalidraw'
    const days = [10, 9, 8].map((ago) => new Date(Date.now() - ago * DAY_MS).toISOString())

    let rev: string | null = null
    const commits: string[] = []
    for (const [index, label] of ['one', 'two', 'three'].entries()) {
      const result = await workspace.save(id, drawing(label), rev)
      if (!result.ok) throw new Error('save failed')
      rev = result.rev
      git(root, null, 'add', '-A')
      git(root, days[index] ?? null, 'commit', '--quiet', '-m', label)
      commits.unshift(git(root, null, 'rev-parse', 'HEAD').trim())
    }
    const fourth = await workspace.save(id, drawing('four'), rev)
    if (!fourth.ok) throw new Error('save failed')

    const entries = await workspace.history(id)
    expect(entries[0]?.rev).toBe(fourth.rev)
    // The current file, three snapshots and three commits; a commit and a snapshot of the same content stay two entries.
    expect(entries).toHaveLength(7)
    const shas = entries.filter((entry) => /^[0-9a-f]{40}$/.test(entry.rev))
    expect(shas.map((entry) => entry.rev)).toEqual(commits)
    const times = entries.map((entry) => Date.parse(entry.at))
    expect(times).toEqual(times.toSorted((a, b) => b - a))
    expect(shas.map((entry) => entry.size)).toEqual(
      ['three', 'two', 'one'].map((label) => Buffer.byteLength(serialiseDrawing(drawing(label)))),
    )

    // The sha of the newest commit reads the committed document.
    expect(await workspace.readRevision(id, commits[0] ?? '')).toEqual(drawing('three'))
    expect(await workspace.readRevision(id, commits[2] ?? '')).toEqual(drawing('one'))
  })

  test('sizing 20 revisions takes two git processes', async () => {
    const root = await repository()
    const id = 'a b.excalidraw'
    for (let version = 0; version < 20; version++) {
      await writeFile(join(root, id), serialiseDrawing(drawing('x'.repeat(version + 1))))
      git(root, null, 'add', '-A')
      git(root, null, 'commit', '--quiet', '-m', `v${version}`)
    }
    // A `git` first on PATH that notes each start and runs the real one.
    const shim = await folder('draw-shim-')
    const starts = join(shim, 'starts')
    const real = Bun.which('git') ?? 'git'
    await writeFile(
      join(shim, 'git'),
      `#!/bin/sh\necho start >> '${starts}'\nexec '${real}' "$@"\n`,
      {
        mode: 0o755,
      },
    )
    const path = process.env['PATH']
    process.env['PATH'] = `${shim}:${path}`
    try {
      const entries = await gitHistorySource(root).list(id, 50)
      expect(entries.map((entry) => entry.size)).toEqual(
        Array.from({ length: 20 }, (_, index) =>
          Buffer.byteLength(serialiseDrawing(drawing('x'.repeat(20 - index)))),
        ),
      )
    } finally {
      process.env['PATH'] = path
    }
    expect((await readFile(starts, 'utf8')).trim().split('\n')).toHaveLength(2)
  })

  test('a sha git does not have is not-found', async () => {
    const root = await repository()
    const workspace = open({ root })
    const first = await workspace.save('a.excalidraw', drawing('one'), null)
    if (!first.ok) throw new Error('save failed')
    git(root, null, 'add', '-A')
    git(root, null, 'commit', '--quiet', '-m', 'one')

    await expect(workspace.readRevision('a.excalidraw', 'a'.repeat(40))).rejects.toMatchObject({
      code: 'not-found',
    })
  })

  test('a plain folder lists no commits', async () => {
    const root = await folder('draw-plain-')
    const source = gitHistorySource(root)
    expect(await source.list('a.excalidraw', 50)).toEqual([])
    expect(await source.read('a.excalidraw', 'a'.repeat(40))).toBeNull()

    const workspace = open({ root })
    const first = await workspace.save('a.excalidraw', drawing('one'), null)
    if (!first.ok) throw new Error('save failed')
    await workspace.save('a.excalidraw', drawing('two'), first.rev)
    const entries = await workspace.history('a.excalidraw')
    expect(entries.every((entry) => /^[0-9a-f]{64}$/.test(entry.rev))).toBe(true)
    expect(entries).toHaveLength(2)
  })

  test('a drawing git does not know, a deleted one and a malformed rev give nothing', async () => {
    const root = await repository()
    const source = gitHistorySource(root)
    await writeFile(join(root, 'a.excalidraw'), serialiseDrawing(drawing('one')))
    git(root, null, 'add', '-A')
    git(root, null, 'commit', '--quiet', '-m', 'one')
    const sha = git(root, null, 'rev-parse', 'HEAD').trim()

    expect(await source.list('untracked.excalidraw', 50)).toEqual([])
    expect(await source.read('a.excalidraw', sha.slice(0, 12))).toBeNull()
    expect(await source.read('a.excalidraw', `${sha}; echo`)).toBeNull()
    expect((await source.list('a.excalidraw', 50)).map((entry) => entry.rev)).toEqual([sha])

    // The commit that deletes the file holds no version.
    git(root, null, 'rm', '--quiet', 'a.excalidraw')
    git(root, null, 'commit', '--quiet', '-m', 'delete')
    expect((await source.list('a.excalidraw', 50)).map((entry) => entry.rev)).toEqual([sha])
  })

  test('an id with a glob character does not list the commits of its siblings', async () => {
    const root = await repository()
    const source = gitHistorySource(root)
    const text = serialiseDrawing(drawing('one'))
    await writeFile(join(root, 'd*.excalidraw'), text)
    git(root, null, 'add', '-A')
    git(root, null, 'commit', '--quiet', '-m', 'glob')
    const globSha = git(root, null, 'rev-parse', 'HEAD').trim()
    for (const index of [1, 2]) {
      await writeFile(join(root, 'd1.excalidraw'), serialiseDrawing(drawing(`sibling ${index}`)))
      git(root, null, 'add', '-A')
      git(root, null, 'commit', '--quiet', '-m', `sibling ${index}`)
    }

    expect((await source.list('d*.excalidraw', 1)).map((entry) => entry.rev)).toEqual([globSha])
  })

  test('a folder below the repository top reads its own commits', async () => {
    const top = await repository()
    const root = join(top, 'notes')
    const workspace = open({ root })
    const first = await workspace.save('b.excalidraw', drawing('one'), null)
    if (!first.ok) throw new Error('save failed')
    git(top, null, 'add', '-A')
    git(top, null, 'commit', '--quiet', '-m', 'one')
    const sha = git(top, null, 'rev-parse', 'HEAD').trim()

    expect((await workspace.history('b.excalidraw')).map((entry) => entry.rev)).toContain(sha)
    expect(await workspace.readRevision('b.excalidraw', sha)).toEqual(drawing('one'))
  })
})

describe('conformance on a repository folder', () => {
  let clock = Date.now()
  for (const conformance of workspaceConformance(async () => {
    const root = await repository()
    clock = Date.now()
    return {
      workspace: open({ root, now: () => clock }),
      outsideWrite: async (id, doc) => {
        const temp = join(root, `${id}.agent.tmp`)
        await writeFile(temp, serialiseDrawing(doc))
        await rename(temp, join(root, id))
      },
      advanceDays: (days) => {
        clock += days * DAY_MS
      },
    }
  })) {
    test(conformance.name, conformance.run)
  }
})
