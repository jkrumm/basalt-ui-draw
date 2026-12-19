// The rules every Workspace keeps, as cases a store's test file registers: `test(c.name, c.run)`. It imports
// no test runner (the core may not import `bun:test`); `run` throws an Error on a failure.

import { serialiseDrawing } from './format.js'
import type { DrawingFile } from './format.js'
import { utf8 } from './utf8.js'
import { revOf } from './workspace.js'
import type { Change, DrawingId, Rev, SaveResult, Workspace } from './workspace.js'

export interface ConformanceHarness {
  workspace: Workspace
  cleanup?: () => void | Promise<void>
  /** Writes behind the store's back, as an editor or a sync tool would. */
  outsideWrite?: (id: DrawingId, doc: DrawingFile) => void | Promise<void>
  /** Moves the store's clock `n` days forward. */
  advanceDays?: (n: number) => void | Promise<void>
}

export interface ConformanceOptions {
  /** The store keeps a snapshot of the previous content on every content-changing save. Default true. */
  snapshotOnOverwrite?: boolean
}

export interface ConformanceCase {
  name: string
  run: () => Promise<void>
}

const { setTimeout: later } = globalThis as unknown as {
  setTimeout: (callback: () => void, ms: number) => unknown
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    later(resolve, ms)
  })
}

function drawing(label: string): DrawingFile {
  return {
    type: 'excalidraw',
    version: 2,
    source: 'conformance',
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

const DOC_A = drawing('first')
const DOC_B = drawing('second, ü ß 草')
const DOC_C = drawing('third')

function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function show(value: unknown): string {
  return JSON.stringify(value)
}

function equal(actual: unknown, expected: unknown, what: string): void {
  check(show(actual) === show(expected), `${what}: expected ${show(expected)}, got ${show(actual)}`)
}

function sameDoc(actual: DrawingFile, expected: DrawingFile, what: string): void {
  check(serialiseDrawing(actual) === serialiseDrawing(expected), `${what}: the drawing differs`)
}

function isIso(value: unknown): boolean {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value))
}

/** Runs `action` and expects a WorkspaceError of `code`, thrown or rejected. */
async function fails(action: () => unknown, code: string, what: string): Promise<void> {
  let error: unknown
  try {
    await action()
  } catch (caught) {
    error = caught
  }
  check(error !== undefined, `${what}: expected ${code}, but it succeeded`)
  const actual = (error as { code?: unknown }).code
  check(actual === code, `${what}: expected ${code}, got ${show(actual)} (${String(error)})`)
}

function created(result: SaveResult, what: string): Rev {
  if (!result.ok) throw new Error(`${what}: expected ok, got a conflict at ${result.conflict.rev}`)
  return result.rev
}

async function revFor(doc: DrawingFile): Promise<Rev> {
  return revOf(serialiseDrawing(doc))
}

/** Resolves once a change matching `wanted` is in `seen`; throws after `ms`. */
async function waitFor(seen: Change[], wanted: Change, what: string, ms = 1000): Promise<void> {
  const deadline = Date.now() + ms
  while (!seen.some((change) => change.id === wanted.id && change.rev === wanted.rev)) {
    check(Date.now() < deadline, `${what}: no ${show(wanted)} within ${ms} ms, saw ${show(seen)}`)
    await delay(10)
  }
}

type Body = (harness: ConformanceHarness, snapshots: boolean) => Promise<void>

const CASES: [string, Body][] = [
  [
    'create',
    async ({ workspace }) => {
      const rev = created(await workspace.save('a.excalidraw', DOC_A, null), 'save')
      equal(rev, await revFor(DOC_A), 'rev')
      const stored = await workspace.read('a.excalidraw')
      sameDoc(stored.doc, DOC_A, 'read')
      equal(stored.rev, rev, 'read rev')
    },
  ],
  [
    'create-exists',
    async ({ workspace }) => {
      const rev = created(await workspace.save('a.excalidraw', DOC_A, null), 'create')
      const result = await workspace.save('a.excalidraw', DOC_B, null)
      check(!result.ok, 'a null base on an existing id must be a conflict')
      equal(result.conflict.rev, rev, 'conflict rev')
      sameDoc(result.conflict.doc, DOC_A, 'conflict doc')
      const stored = await workspace.read('a.excalidraw')
      sameDoc(stored.doc, DOC_A, 'read after the conflict')
      equal(stored.rev, rev, 'rev after the conflict')
    },
  ],
  [
    'update',
    async ({ workspace }) => {
      const first = created(await workspace.save('a.excalidraw', DOC_A, null), 'create')
      const second = created(await workspace.save('a.excalidraw', DOC_B, first), 'update')
      check(second !== first, 'an update with new content must give a new rev')
      equal(second, await revFor(DOC_B), 'rev')
      const stored = await workspace.read('a.excalidraw')
      sameDoc(stored.doc, DOC_B, 'read')
      equal(stored.rev, second, 'read rev')
    },
  ],
  [
    'same-content',
    async ({ workspace }) => {
      const rev = created(await workspace.save('a.excalidraw', DOC_A, null), 'create')
      const before = await workspace.history('a.excalidraw')
      const again = created(
        await workspace.save('a.excalidraw', drawing('first'), rev),
        'same save',
      )
      equal(again, rev, 'rev of the same content')
      equal((await workspace.history('a.excalidraw')).length, before.length, 'history length')
      equal((await workspace.read('a.excalidraw')).rev, rev, 'read rev')
    },
  ],
  [
    'stale',
    async ({ workspace }) => {
      const first = created(await workspace.save('a.excalidraw', DOC_A, null), 'create')
      const second = created(await workspace.save('a.excalidraw', DOC_B, first), 'update')
      const result = await workspace.save('a.excalidraw', DOC_C, first)
      check(!result.ok, 'an old base must be a conflict')
      equal(result.conflict.rev, second, 'conflict rev')
      sameDoc(result.conflict.doc, DOC_B, 'conflict doc')
      const stored = await workspace.read('a.excalidraw')
      sameDoc(stored.doc, DOC_B, 'read after the conflict')
      equal(stored.rev, second, 'rev after the conflict')
    },
  ],
  [
    'missing-base',
    async ({ workspace }) => {
      const base = await revFor(DOC_A)
      await fails(() => workspace.save('missing.excalidraw', DOC_A, base), 'not-found', 'save')
      await fails(() => workspace.read('missing.excalidraw'), 'not-found', 'read')
    },
  ],
  [
    'list',
    async ({ workspace }) => {
      const ids = [
        'b.excalidraw',
        'a/z.excalidraw',
        'ü.excalidraw',
        'a/b/c.excalidraw',
        'ab.excalidraw',
        'A.excalidraw',
      ]
      for (const id of ids) created(await workspace.save(id, DOC_B, null), `save ${id}`)
      await workspace.mkdir('empty/inner')
      const listing = await workspace.list()
      equal(
        listing.drawings.map((entry) => entry.id),
        [
          'A.excalidraw',
          'a/b/c.excalidraw',
          'a/z.excalidraw',
          'ab.excalidraw',
          'b.excalidraw',
          'ü.excalidraw',
        ],
        'ids in code-unit order',
      )
      for (const folder of ['a', 'a/b', 'empty/inner']) {
        check(listing.folders.includes(folder), `folders lack ${folder}: ${show(listing.folders)}`)
      }
      equal(new Set(listing.folders).size, listing.folders.length, 'distinct folders')
      const rev = await revFor(DOC_B)
      const size = utf8(serialiseDrawing(DOC_B)).length
      for (const entry of listing.drawings) {
        equal(entry.rev, rev, `rev of ${entry.id}`)
        equal(entry.size, size, `size of ${entry.id}`)
        check(isIso(entry.updatedAt), `updatedAt of ${entry.id} is ${show(entry.updatedAt)}`)
        check(entry.trashedAt === undefined, `a live ${entry.id} has a trashedAt`)
      }
      const inA = await workspace.list({ folder: 'a' })
      equal(
        inA.drawings.map((entry) => entry.id),
        ['a/b/c.excalidraw', 'a/z.excalidraw'],
        'ids in folder a',
      )
    },
  ],
  [
    'move',
    async ({ workspace }, snapshots) => {
      const first = created(await workspace.save('m/a.excalidraw', DOC_A, null), 'create')
      const second = created(await workspace.save('m/a.excalidraw', DOC_B, first), 'update')
      await workspace.move('m/a.excalidraw', 'n/deep/b.excalidraw')
      const stored = await workspace.read('n/deep/b.excalidraw')
      sameDoc(stored.doc, DOC_B, 'moved content')
      equal(stored.rev, second, 'moved rev')
      await fails(() => workspace.read('m/a.excalidraw'), 'not-found', 'read of the old id')
      const revs = (await workspace.history('n/deep/b.excalidraw')).map((entry) => entry.rev)
      if (snapshots) check(revs.includes(first), `history did not follow the move: ${show(revs)}`)
      const { folders } = await workspace.list()
      check(folders.includes('n') && folders.includes('n/deep'), `folders: ${show(folders)}`)

      created(await workspace.save('other.excalidraw', DOC_C, null), 'create other')
      await fails(
        () => workspace.move('other.excalidraw', 'n/deep/b.excalidraw'),
        'exists',
        'move onto an existing id',
      )
      await fails(
        () => workspace.move('missing.excalidraw', 'fresh.excalidraw'),
        'not-found',
        'move of a missing id',
      )
      await workspace.move('other.excalidraw', 'other.excalidraw')
      sameDoc((await workspace.read('other.excalidraw')).doc, DOC_C, 'move onto itself')
      sameDoc((await workspace.read('n/deep/b.excalidraw')).doc, DOC_B, 'target after the refusal')
    },
  ],
  [
    'mkdir',
    async ({ workspace }) => {
      await workspace.mkdir('empty')
      await workspace.mkdir('x/y')
      await workspace.mkdir('empty')
      const listing = await workspace.list()
      check(listing.folders.includes('empty'), `folders lack empty: ${show(listing.folders)}`)
      check(listing.folders.includes('x/y'), `folders lack x/y: ${show(listing.folders)}`)
      equal(listing.folders.filter((folder) => folder === 'empty').length, 1, 'empty listed once')
      equal(listing.drawings, [], 'drawings')
    },
  ],
  [
    'trash-restore',
    async ({ workspace }) => {
      const id = 't/a.excalidraw'
      const rev = created(await workspace.save(id, DOC_A, null), 'create')
      await workspace.trash(id)
      check(
        !(await workspace.list()).drawings.some((entry) => entry.id === id),
        'a trashed drawing is still in list()',
      )
      const inTrash = (await workspace.list({ trash: true })).drawings.find(
        (entry) => entry.id === id,
      )
      check(inTrash !== undefined, 'the trashed drawing is not in list({ trash: true })')
      check(isIso(inTrash.trashedAt), `trashedAt is ${show(inTrash.trashedAt)}`)
      await fails(() => workspace.read(id), 'not-found', 'read of a trashed drawing')

      equal(await workspace.restore(id), id, 'restored id')
      const stored = await workspace.read(id)
      sameDoc(stored.doc, DOC_A, 'restored content')
      equal(stored.rev, rev, 'restored rev')

      await workspace.trash(id)
      created(await workspace.save(id, DOC_B, null), 'create over the trashed id')
      await fails(() => workspace.restore(id), 'exists', 'restore onto a taken id')
      await delay(5)
      await workspace.trash(id)
      await workspace.restore(id)
      sameDoc(
        (await workspace.read(id)).doc,
        DOC_B,
        'restore of two trashed copies takes the newest',
      )
    },
  ],
  [
    'trash-retention',
    async ({ workspace, advanceDays }) => {
      check(advanceDays !== undefined, 'this case needs the harness to give advanceDays')
      created(await workspace.save('old.excalidraw', DOC_A, null), 'create')
      await workspace.trash('old.excalidraw')
      const inTrash = async (): Promise<boolean> =>
        (await workspace.list({ trash: true })).drawings.some(
          (entry) => entry.id === 'old.excalidraw',
        )
      await advanceDays(29)
      check(await inTrash(), 'a drawing trashed 29 days ago is gone')
      await advanceDays(2)
      check(!(await inTrash()), 'a drawing trashed 31 days ago is still in the trash')
      await fails(() => workspace.restore('old.excalidraw'), 'not-found', 'restore after 31 days')
    },
  ],
  [
    'history',
    async ({ workspace }, snapshots) => {
      const id = 'h.excalidraw'
      const first = created(await workspace.save(id, DOC_A, null), 'first save')
      const second = created(await workspace.save(id, DOC_B, first), 'second save')
      const third = created(await workspace.save(id, DOC_C, second), 'third save')
      const entries = await workspace.history(id)
      for (let index = 1; index < entries.length; index++) {
        check(
          Date.parse(entries[index - 1]?.at ?? '') >= Date.parse(entries[index]?.at ?? ''),
          `history is not newest first: ${show(entries)}`,
        )
      }
      if (snapshots) {
        check(entries.length >= 3, `history has ${entries.length} entries, expected at least 3`)
        equal(
          entries.slice(0, 3).map((entry) => entry.rev),
          [third, second, first],
          'the three newest revs',
        )
        sameDoc(await workspace.readRevision(id, first), DOC_A, 'readRevision of the first rev')
      }
      for (const entry of entries) {
        check(isIso(entry.at), `at is ${show(entry.at)}`)
        const doc = await workspace.readRevision(id, entry.rev)
        equal(await revFor(doc), entry.rev, 'rev of readRevision')
      }
      const limited = await workspace.history(id, { limit: 1 })
      check(limited.length <= 1, `limit 1 gave ${limited.length} entries`)
      if (snapshots) equal(limited.length, 1, 'entries with limit 1')
      await fails(
        async () => workspace.readRevision(id, await revOf('no such revision')),
        'not-found',
        'readRevision of an unknown rev',
      )
    },
  ],
  [
    'watch',
    async ({ workspace, outsideWrite }) => {
      const id = 'w.excalidraw'
      const first = created(await workspace.save(id, DOC_A, null), 'create')
      const seen: Change[] = []
      const stop = workspace.watch(id, (change) => seen.push(change))
      const second = created(await workspace.save(id, DOC_B, first), 'update')
      await waitFor(seen, { id, rev: second }, 'own save')
      stop()
      const count = seen.length
      created(await workspace.save(id, DOC_C, second), 'save after unsubscribe')
      await delay(250)
      equal(seen.slice(count), [], 'changes after unsubscribe')

      const after: Change[] = []
      const stopAfter = workspace.watch(id, (change) => after.push(change))
      await workspace.trash(id)
      await waitFor(after, { id, rev: null }, 'trash')
      await workspace.restore(id)
      after.length = 0
      await workspace.move(id, 'moved.excalidraw')
      await waitFor(after, { id, rev: null }, 'move away')
      stopAfter()

      if (outsideWrite === undefined) return
      const outside: Change[] = []
      const stopOutside = workspace.watch(id, (change) => outside.push(change))
      await outsideWrite(id, DOC_A)
      await waitFor(outside, { id, rev: await revFor(DOC_A) }, 'outside write')
      stopOutside()
    },
  ],
  [
    'concurrent',
    async ({ workspace }) => {
      const id = 'c.excalidraw'
      const base = created(await workspace.save(id, DOC_A, null), 'create')
      const results = await Promise.all([
        workspace.save(id, DOC_B, base),
        workspace.save(id, DOC_C, base),
      ])
      const won = results.filter((result) => result.ok)
      const lost = results.filter((result) => !result.ok)
      equal([won.length, lost.length], [1, 1], 'ok and conflict counts')
      const winner = results[0]?.ok ? DOC_B : DOC_C
      const stored = await workspace.read(id)
      sameDoc(stored.doc, winner, 'the stored drawing is the winner')
      const conflict = lost[0]
      if (conflict !== undefined && !conflict.ok)
        equal(conflict.conflict.rev, stored.rev, 'conflict rev')
    },
  ],
  [
    'invalid-ids',
    async ({ workspace }) => {
      const good = 'good.excalidraw'
      const rev = created(await workspace.save(good, DOC_A, null), 'create')
      const bad = [
        '../x.excalidraw',
        '/x.excalidraw',
        'a//b.excalidraw',
        'a\\b.excalidraw',
        '.h/x.excalidraw',
        'a/b.txt',
        '',
      ]
      for (const id of bad) {
        const label = show(id)
        await fails(() => workspace.read(id), 'invalid-id', `read ${label}`)
        await fails(() => workspace.save(id, DOC_A, null), 'invalid-id', `save ${label}`)
        await fails(
          () => workspace.move(id, 'fresh.excalidraw'),
          'invalid-id',
          `move from ${label}`,
        )
        await fails(() => workspace.move(good, id), 'invalid-id', `move to ${label}`)
        await fails(() => workspace.trash(id), 'invalid-id', `trash ${label}`)
        await fails(() => workspace.restore(id), 'invalid-id', `restore ${label}`)
        await fails(() => workspace.history(id), 'invalid-id', `history ${label}`)
        await fails(() => workspace.readRevision(id, rev), 'invalid-id', `readRevision ${label}`)
        await fails(() => workspace.watch(id, () => undefined), 'invalid-id', `watch ${label}`)
      }
      sameDoc((await workspace.read(good)).doc, DOC_A, 'the good drawing after the refusals')
    },
  ],
]

/** The 15 cases every Workspace passes; `make` gives a fresh store per case. */
export function workspaceConformance(
  make: () => ConformanceHarness | Promise<ConformanceHarness>,
  options: ConformanceOptions = {},
): ConformanceCase[] {
  const snapshots = options.snapshotOnOverwrite ?? true
  return CASES.map(([name, body]) => ({
    name,
    run: async () => {
      const harness = await make()
      try {
        await body(harness, snapshots)
      } finally {
        await harness.cleanup?.()
      }
    },
  }))
}
