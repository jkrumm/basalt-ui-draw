import { afterEach, expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Change, DrawingId, Rev } from '../../src/core/index.ts'
import { createWatchHub } from '../../src/node/watch.ts'
import { EVENT_MS } from '../setup/budget'

const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

const sleep = (ms: number): Promise<void> =>
  new Promise((done) => {
    setTimeout(done, ms)
  })

test('a write right after watch is reported when the baseline read is slow', async () => {
  const root = await mkdtemp(join(tmpdir(), 'draw-hub-'))
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  const path = join(root, 'slow.excalidraw')
  await writeFile(path, 'one')
  const id = 'slow.excalidraw' as DrawingId
  const hub = createWatchHub({
    root,
    pathOf: () => path,
    // The rev of the file now, 20 ms late: a slow read, as on a loaded runner.
    revOf: async () => {
      await sleep(20)
      return readFileSync(path, 'utf8') as Rev
    },
  })
  // The baseline is the text at the call, read at once; its rev comes 20 ms late.
  const text = readFileSync(path, 'utf8')
  const baseline = async (): Promise<Rev | null> => {
    await sleep(20)
    return text as Rev
  }
  cleanups.push(() => hub.close())

  const seen: Change[] = []
  const stop = hub.watch(id, (change) => seen.push(change), baseline)
  writeFileSync(path, 'two')
  const deadline = Date.now() + EVENT_MS
  while (!seen.some((change) => change.rev === 'two') && Date.now() < deadline) await sleep(10)
  stop()

  expect(seen.some((change) => change.rev === 'two')).toBe(true)
  expect(seen.some((change) => change.rev === 'one')).toBe(false)
})

test('a listener that throws is logged and the others still hear', () => {
  const hub = createWatchHub({
    root: tmpdir(),
    pathOf: (id) => join(tmpdir(), id),
    revOf: async () => null,
  })
  cleanups.push(() => hub.close())
  const seen: Change[] = []
  const id = 'no-such.excalidraw' as DrawingId
  const baseline = async (): Promise<Rev | null> => null
  hub.watch(
    id,
    () => {
      throw new Error('listener')
    },
    baseline,
  )
  hub.watch(id, (change) => seen.push(change), baseline)
  const quiet = console.error
  const logged: unknown[][] = []
  console.error = (...args: unknown[]) => logged.push(args)
  try {
    hub.report(id, 'one' as Rev)
  } finally {
    console.error = quiet
  }

  expect(seen).toHaveLength(1)
  expect(logged).toHaveLength(1)
})

test('a second subscriber to the same id does not replace the first baseline', async () => {
  const root = await mkdtemp(join(tmpdir(), 'draw-hub-'))
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  const path = join(root, 'two.excalidraw')
  await writeFile(path, 'one')
  const id = 'two.excalidraw' as DrawingId
  const hub = createWatchHub({
    root,
    pathOf: () => path,
    revOf: async () => {
      await sleep(20)
      return readFileSync(path, 'utf8') as Rev
    },
  })
  cleanups.push(() => hub.close())

  // The first subscriber's baseline is 'one'; its read finishes 20 ms later, after the write and the second subscriber.
  const firstBaseline = async (): Promise<Rev | null> => {
    await sleep(20)
    return 'one' as Rev
  }
  const firstSeen: Change[] = []
  const stopFirst = hub.watch(id, (change) => firstSeen.push(change), firstBaseline)
  writeFileSync(path, 'two')
  const secondBaseline = async (): Promise<Rev | null> => {
    await sleep(20)
    return 'two' as Rev
  }
  const stopSecond = hub.watch(id, () => undefined, secondBaseline)
  const deadline = Date.now() + EVENT_MS
  while (!firstSeen.some((change) => change.rev === 'two') && Date.now() < deadline) await sleep(10)
  stopFirst()
  stopSecond()

  expect(firstSeen.some((change) => change.rev === 'two')).toBe(true)
})
