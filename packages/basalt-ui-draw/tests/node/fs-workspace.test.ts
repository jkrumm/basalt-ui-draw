import { afterEach, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import {
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rename,
  rm,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { revOf, serialiseDrawing, workspaceConformance } from '../../src/core/index.ts'
import type { DrawingFile } from '../../src/core/index.ts'
import { createFsWorkspace, resolveStateDir } from '../../src/node/index.ts'
import type { FsWorkspace } from '../../src/node/index.ts'

const DAY_MS = 86_400_000
/** macOS by default; the Linux of CI does not. */
const ignoresCase = existsSync(tmpdir().toUpperCase())

function drawing(label: string): DrawingFile {
  return {
    type: 'excalidraw',
    version: 2,
    source: 'fs-workspace.test',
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

async function folder(prefix = 'draw-fs-'): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), prefix))
  temporary.push(path)
  return path
}

function open(options: Parameters<typeof createFsWorkspace>[0]): FsWorkspace {
  const workspace = createFsWorkspace(options)
  opened.push(workspace)
  return workspace
}

afterEach(async () => {
  for (const workspace of opened.splice(0)) workspace.close()
  for (const path of temporary.splice(0)) await rm(path, { recursive: true, force: true })
})

/** What an agent does: a temp file, then a rename over the target. */
async function outsideWrite(root: string, id: string, doc: DrawingFile): Promise<void> {
  const target = join(root, id)
  const temp = `${target}.agent.tmp`
  await writeFile(temp, serialiseDrawing(doc))
  await rename(temp, target)
}

function git(root: string, ...args: string[]): void {
  const env = { ...process.env }
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[name]
  execFileSync('git', args, { cwd: root, env, stdio: 'ignore' })
}

describe('conformance', () => {
  let clock = Date.now()
  for (const conformance of workspaceConformance(async () => {
    const root = await folder()
    clock = Date.now()
    const workspace = open({ root, now: () => clock })
    return {
      workspace,
      outsideWrite: (id, doc) => outsideWrite(root, id, doc),
      advanceDays: (days) => {
        clock += days * DAY_MS
      },
    }
  })) {
    test(conformance.name, conformance.run)
  }
})

describe('the file store', () => {
  test('a symlink out of the root is invalid-id', async () => {
    const root = await folder()
    const outside = await folder('draw-outside-')
    await writeFile(join(outside, 'secret.excalidraw'), serialiseDrawing(drawing('secret')))
    await symlink(outside, join(root, 'out'))
    const workspace = open({ root })

    for (const action of [
      () => workspace.read('out/secret.excalidraw'),
      () => workspace.save('out/new.excalidraw', drawing('x'), null),
      () => workspace.trash('out/secret.excalidraw'),
      () => workspace.move('out/secret.excalidraw', 'in.excalidraw'),
      () => workspace.mkdir('out/made'),
    ]) {
      await expect(action()).rejects.toMatchObject({ code: 'invalid-id' })
    }
    expect(existsSync(join(outside, 'new.excalidraw'))).toBe(false)
    expect((await workspace.list()).drawings).toEqual([])
  })

  test('a file an agent formatted differently reads with the canonical rev', async () => {
    const root = await folder()
    const doc = drawing('compact')
    await writeFile(join(root, 'a.excalidraw'), JSON.stringify(doc))
    const workspace = open({ root })
    const canonical = await revOf(serialiseDrawing(doc))

    expect((await workspace.read('a.excalidraw')).rev).toBe(canonical)
    const listed = (await workspace.list()).drawings[0]
    expect(listed?.rev).toBe(canonical)
    expect(listed?.size).toBe(Buffer.byteLength(serialiseDrawing(doc)))

    const saved = await workspace.save('a.excalidraw', drawing('next'), canonical)
    expect(saved.ok).toBe(true)
    // The compact bytes were kept as they were, under the canonical rev.
    expect(await workspace.readRevision('a.excalidraw', canonical)).toEqual(doc)
  })

  test('a stale lock is taken over and a fresh one is waited for', async () => {
    const root = await folder()
    const stateDir = await folder('draw-state-')
    const workspace = open({ root, stateDir })
    const lock = join(
      stateDir,
      'locks',
      `${createHash('sha1').update('l.excalidraw').digest('hex')}.lock`,
    )
    await mkdir(join(stateDir, 'locks'), { recursive: true })
    await writeFile(lock, '')
    const old = new Date(Date.now() - 60_000)
    await utimes(lock, old, old)

    const started = Date.now()
    const result = await workspace.save('l.excalidraw', drawing('after the stale lock'), null)
    expect(result.ok).toBe(true)
    expect(Date.now() - started).toBeLessThan(1500)
    expect(existsSync(lock)).toBe(false)

    await writeFile(lock, '')
    setTimeout(() => void rm(lock, { force: true }), 200)
    const waited = Date.now()
    expect((await workspace.save('m.excalidraw', drawing('m'), null)).ok).toBe(true)
    expect(
      (
        await workspace.save(
          'l.excalidraw',
          drawing('l2'),
          await revOf(serialiseDrawing(drawing('after the stale lock'))),
        )
      ).ok,
    ).toBe(true)
    expect(Date.now() - waited).toBeGreaterThanOrEqual(150)
  })

  test('a file that does not parse throws invalid-file but is listed with its raw rev', async () => {
    const root = await folder()
    await writeFile(join(root, 'broken.excalidraw'), 'not json at all')
    const workspace = open({ root })

    await expect(workspace.read('broken.excalidraw')).rejects.toMatchObject({
      code: 'invalid-file',
    })
    const raw = createHash('sha256').update('not json at all').digest('hex')
    const listed = (await workspace.list()).drawings
    expect(listed.map((entry) => [entry.id, entry.rev])).toEqual([['broken.excalidraw', raw]])
    // Whoever saw the raw rev can replace it; anyone else is refused.
    await expect(workspace.save('broken.excalidraw', drawing('x'), null)).rejects.toMatchObject({
      code: 'invalid-file',
    })
    expect((await workspace.save('broken.excalidraw', drawing('fixed'), raw)).ok).toBe(true)
  })

  test('51 overwrites leave 50 snapshots', async () => {
    const root = await folder()
    const stateDir = await folder('draw-state-')
    const workspace = open({ root, stateDir })
    let rev = (await workspace.save('s.excalidraw', drawing('v0'), null)) as { rev: string }
    for (let version = 1; version <= 51; version++) {
      rev = (await workspace.save('s.excalidraw', drawing(`v${version}`), rev.rev)) as {
        rev: string
      }
    }
    expect(await readdir(join(stateDir, 'history', 's.excalidraw'))).toHaveLength(50)
    // The current file and its 50 snapshots, newest first.
    expect(await workspace.history('s.excalidraw', { limit: 100 })).toHaveLength(51)
    expect(await workspace.history('s.excalidraw')).toHaveLength(50)
  })

  test('a replaced version with an old mtime is still kept when the history is full', async () => {
    const root = await folder()
    const workspace = open({ root, historyLimit: 3 })
    let rev: string | null = null
    for (let version = 0; version < 4; version++) {
      const saved = await workspace.save('o.excalidraw', drawing(`v${version}`), rev)
      if (!saved.ok) throw new Error('save failed')
      rev = saved.rev
    }
    // A sync tool puts a file back with a years-old mtime; the user saves over it.
    const restored = drawing('from a backup')
    await writeFile(join(root, 'o.excalidraw'), serialiseDrawing(restored))
    const old = new Date('2020-01-01T00:00:00Z')
    await utimes(join(root, 'o.excalidraw'), old, old)
    const backupRev = await revOf(serialiseDrawing(restored))
    const next = await workspace.save('o.excalidraw', drawing('after'), backupRev)
    expect(next.ok).toBe(true)

    expect(await workspace.readRevision('o.excalidraw', backupRev)).toEqual(restored)
    const entries = await workspace.history('o.excalidraw', { limit: 10 })
    expect(entries).toHaveLength(4)
    for (let index = 1; index < entries.length; index++) {
      expect(Date.parse(entries[index - 1]?.at ?? '')).toBeGreaterThanOrEqual(
        Date.parse(entries[index]?.at ?? ''),
      )
    }
  })

  test('a move that changes only the case of the name renames the file and keeps its history', async () => {
    const root = await folder()
    const workspace = open({ root })
    const first = await workspace.save('plan.excalidraw', drawing('one'), null)
    if (!first.ok) throw new Error('save failed')
    await workspace.save('plan.excalidraw', drawing('two'), first.rev)

    await workspace.move('plan.excalidraw', 'Plan.excalidraw')

    expect((await workspace.list()).drawings.map((entry) => entry.id)).toEqual(['Plan.excalidraw'])
    expect(await workspace.readRevision('Plan.excalidraw', first.rev)).toEqual(drawing('one'))
  })

  test.skipIf(!ignoresCase)('a folder part in another case stays exists', async () => {
    const root = await folder()
    const workspace = open({ root })
    await workspace.save('a/plan.excalidraw', drawing('one'), null)

    await expect(workspace.move('a/plan.excalidraw', 'A/Plan.excalidraw')).rejects.toMatchObject({
      code: 'exists',
    })
  })

  test('a failed start is tried again, and a watcher from before it hears the next write', async () => {
    const root = join(await folder(), 'root')
    // A file where the folder belongs: setup fails.
    await writeFile(root, '')
    const workspace = open({ root })
    const quiet = console.error
    const logged: unknown[] = []
    console.error = (...args: unknown[]) => logged.push(args)
    const seen: unknown[] = []
    try {
      workspace.watch('a.excalidraw', (change) => seen.push(change.rev))
      await expect(workspace.list()).rejects.toThrow()
      workspace.close()

      workspace.watch('a.excalidraw', (change) => seen.push(change.rev))
      await expect(workspace.list()).rejects.toThrow()
      await rm(root)
      const saved = await workspace.save('a.excalidraw', drawing('one'), null)
      if (!saved.ok) throw new Error('save failed')

      expect((await workspace.list()).drawings).toHaveLength(1)
      expect(seen).toEqual([saved.rev])
      expect(logged.length).toBeGreaterThan(0)
    } finally {
      console.error = quiet
    }
  })

  test('after a move the oldest snapshot is the one pruned', async () => {
    const root = await folder()
    const workspace = open({ root, historyLimit: 3 })
    const revs: string[] = []
    let base: string | null = null
    for (let version = 0; version < 4; version++) {
      const saved = await workspace.save('a.excalidraw', drawing(`v${version}`), base)
      if (!saved.ok) throw new Error('save failed')
      revs.push(saved.rev)
      base = saved.rev
      await new Promise((done) => setTimeout(done, 5))
    }
    await workspace.move('a.excalidraw', 'b.excalidraw')
    const next = await workspace.save('b.excalidraw', drawing('v4'), base)
    expect(next.ok).toBe(true)

    // v0 was saved first: it goes; v1 to v3 stay.
    await expect(workspace.readRevision('b.excalidraw', revs[0] ?? '')).rejects.toMatchObject({
      code: 'not-found',
    })
    for (const rev of revs.slice(1)) {
      expect(await revOf(serialiseDrawing(await workspace.readRevision('b.excalidraw', rev)))).toBe(
        rev,
      )
    }
  })

  test('the state folder is <root>/.draw in a plain folder', async () => {
    const root = await folder()
    const workspace = open({ root })
    const first = await workspace.save('p.excalidraw', drawing('one'), null)
    if (!first.ok) throw new Error('create failed')
    await workspace.save('p.excalidraw', drawing('two'), first.rev)

    const real = await realpath(root)
    expect(await resolveStateDir(root)).toBe(join(real, '.draw'))
    expect(existsSync(join(real, '.draw', 'history', 'p.excalidraw'))).toBe(true)
    expect((await workspace.list()).folders).toEqual([])
  })

  test('in a git folder the state is under XDG_STATE_HOME and the root holds no .draw', async () => {
    const root = await folder()
    const xdg = await folder('draw-xdg-')
    const before = process.env['XDG_STATE_HOME']
    process.env['XDG_STATE_HOME'] = xdg
    try {
      git(root, 'init', '--quiet')
      const workspace = open({ root })
      const first = await workspace.save('g.excalidraw', drawing('one'), null)
      if (!first.ok) throw new Error('create failed')
      const second = await workspace.save('g.excalidraw', drawing('two'), first.rev)
      if (!second.ok) throw new Error('update failed')
      await workspace.trash('g.excalidraw')
      await workspace.restore('g.excalidraw')

      const key = createHash('sha256')
        .update(await realpath(root))
        .digest('hex')
        .slice(0, 16)
      const stateDir = join(xdg, 'basalt-ui-draw', key)
      expect(await resolveStateDir(root)).toBe(stateDir)
      expect(existsSync(join(stateDir, 'history', 'g.excalidraw'))).toBe(true)
      expect(existsSync(join(root, '.draw'))).toBe(false)
      expect((await readdir(root)).toSorted()).toEqual(['.git', 'g.excalidraw'])

      // Two saves without a commit: the first version is still readable.
      expect(await workspace.readRevision('g.excalidraw', first.rev)).toEqual(drawing('one'))
    } finally {
      if (before === undefined) delete process.env['XDG_STATE_HOME']
      else process.env['XDG_STATE_HOME'] = before
    }
  })

  test('the stateDir option wins over both defaults', async () => {
    const root = await folder()
    const stateDir = await folder('draw-state-')
    expect(await resolveStateDir(root, stateDir)).toBe(stateDir)
  })
})
