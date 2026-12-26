import { afterEach, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { mkdtemp, mkdir, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { revOf, serialiseDrawing } from '../../src/core/index.ts'
import type { Change, DrawingFile } from '../../src/core/index.ts'
import { createFsWorkspace } from '../../src/node/index.ts'
import { EVENT_MS } from '../setup/budget'
import type { FsWorkspace } from '../../src/node/index.ts'

function drawing(label: string): DrawingFile {
  return {
    type: 'excalidraw',
    version: 2,
    source: 'fs-watch.test',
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

const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

async function setup(): Promise<{ root: string; workspace: FsWorkspace }> {
  const root = await mkdtemp(join(tmpdir(), 'draw-watch-'))
  const workspace = createFsWorkspace({ root })
  cleanups.push(async () => {
    workspace.close()
    await rm(root, { recursive: true, force: true })
  })
  return { root, workspace }
}

const sleep = (ms: number): Promise<void> =>
  new Promise((done) => {
    setTimeout(done, ms)
  })

async function renameWrite(path: string, doc: DrawingFile): Promise<void> {
  await writeFile(`${path}.tmp`, serialiseDrawing(doc))
  await rename(`${path}.tmp`, path)
}

async function until(done: () => boolean, ms: number): Promise<void> {
  const deadline = Date.now() + ms
  while (!done() && Date.now() < deadline) await sleep(10)
}

test('10 outside rename writes 100 ms apart report only written revs, the last one among them', async () => {
  const { root, workspace } = await setup()
  const id = 'agent.excalidraw'
  const first = await workspace.save(id, drawing('start'), null)
  if (!first.ok) throw new Error('create failed')

  const seen: Change[] = []
  const stop = workspace.watch(id, (change) => seen.push(change))
  // The watch attaches once the store has loaded, and a watcher is not armed the instant it is created
  // (docs/spikes/live.md): the first write waits for both.
  await sleep(300)

  const expected: string[] = []
  for (let index = 0; index < 10; index++) {
    const doc = drawing(`write ${index}`)
    expected.push(await revOf(serialiseDrawing(doc)))
    await renameWrite(join(root, id), doc)
    await sleep(100)
  }
  // A late event loop can fold writes into one read, so the count of reports is not the end: the last write's is.
  await until(() => seen.some((change) => change.rev === expected[expected.length - 1]), EVENT_MS)
  stop()

  const revs = seen.map((change) => change.rev)
  expect(new Set(revs).size).toBe(revs.length)
  // A late event loop can let two writes land before one read: the watcher then reports only the later rev.
  // Every reported rev is a write, and the last write is always reported.
  expect(revs.filter((rev) => rev === null || !expected.includes(rev))).toEqual([])
  expect(revs).toContain(expected[expected.length - 1]!)
})

test('the store reports its own save at once and a file event of it adds nothing', async () => {
  const { workspace } = await setup()
  const id = 'own.excalidraw'
  const first = await workspace.save(id, drawing('one'), null)
  if (!first.ok) throw new Error('create failed')

  const seen: Change[] = []
  const stop = workspace.watch(id, (change) => seen.push(change))
  const second = await workspace.save(id, drawing('two'), first.rev)
  if (!second.ok) throw new Error('update failed')
  // Before the 30 ms a file event waits: only the store's own report can have delivered it.
  expect(seen).toEqual([{ id, rev: second.rev }])
  await sleep(300)
  stop()

  expect(seen).toEqual([{ id, rev: second.rev }])
})

test('a watch on a folder that does not exist yet sees the file created in it', async () => {
  const { root, workspace } = await setup()
  const id = 'later/deep/new.excalidraw'
  const seen: Change[] = []
  const stop = workspace.watch(id, (change) => seen.push(change))
  await sleep(300)

  await mkdir(join(root, 'later/deep'), { recursive: true })
  await sleep(100)
  // The folder appears under the watch: its watcher is armed some time after the folder is (docs/spikes/live.md), and
  // the hub reads the file at the arming checks of the new folder, so one write is seen.
  const doc = drawing('created outside')
  const rev = await revOf(serialiseDrawing(doc))
  await renameWrite(join(root, id), doc)
  await until(() => seen.some((change) => change.rev === rev), EVENT_MS)
  stop()

  expect(seen.some((change) => change.rev === rev)).toBe(true)
})

test('a file deleted outside is reported gone', async () => {
  const { root, workspace } = await setup()
  const id = 'gone.excalidraw'
  const saved = await workspace.save(id, drawing('here'), null)
  if (!saved.ok) throw new Error('create failed')
  const seen: Change[] = []
  const stop = workspace.watch(id, (change) => seen.push(change))
  await sleep(300)

  await rm(join(root, id))
  await until(() => seen.some((change) => change.rev === null), EVENT_MS)
  stop()

  expect(seen).toEqual([{ id, rev: null }])
})

test('a write right after watch is reported, every time', async () => {
  const { root, workspace } = await setup()
  // Each drawing is new to the store, so its watch takes the baseline: the write comes straight after the call.
  for (let index = 0; index < 20; index++) {
    const id = `race-${index}.excalidraw`
    writeFileSync(join(root, id), serialiseDrawing(drawing('before watch')))
    const seen: Change[] = []
    const stop = workspace.watch(id, (change) => seen.push(change))
    const doc = drawing(`after watch ${index}`)
    const rev = await revOf(serialiseDrawing(doc))
    writeFileSync(join(root, id), serialiseDrawing(doc))
    await until(() => seen.some((change) => change.rev === rev), EVENT_MS)
    stop()
    expect(seen.some((change) => change.rev === rev)).toBe(true)
  }
})

test('a symlink under the root to a file outside it reports no change, and read refuses it too', async () => {
  const { root, workspace } = await setup()
  const outside = await mkdtemp(join(tmpdir(), 'draw-watch-outside-'))
  cleanups.push(async () => {
    await rm(outside, { recursive: true, force: true })
  })
  const outsideFile = join(outside, 'secret.excalidraw')
  await writeFile(outsideFile, serialiseDrawing(drawing('outside before')))
  const id = 'linked.excalidraw'
  await symlink(outsideFile, join(root, id))
  await expect(workspace.read(id)).rejects.toMatchObject({ code: 'invalid-id' })

  const seen: Change[] = []
  const stop = workspace.watch(id, (change) => seen.push(change))
  await sleep(300)
  await writeFile(outsideFile, serialiseDrawing(drawing('outside after')))
  // Recreating the link is an event under its own name in the root, which the hub reads and compares.
  await rm(join(root, id))
  await symlink(outsideFile, join(root, id))
  // Past the 30 ms debounce and the 500 ms arming check, so a change would have been delivered by now.
  await sleep(1000)
  stop()

  expect(seen).toEqual([])
})

test('a folder under a drawing id is no baseline and no change, and a file written in its place is reported', async () => {
  const { root, workspace } = await setup()
  const id = 'folder.excalidraw'
  await mkdir(join(root, id))
  const seen: Change[] = []
  const stop = workspace.watch(id, (change) => seen.push(change))
  await sleep(300)
  expect(seen).toEqual([])

  await rm(join(root, id), { recursive: true })
  const doc = drawing("a file in the folder's place")
  const rev = await revOf(serialiseDrawing(doc))
  await renameWrite(join(root, id), doc)
  await until(() => seen.some((change) => change.rev === rev), EVENT_MS)
  stop()

  expect(seen.some((change) => change.rev === rev)).toBe(true)
})
