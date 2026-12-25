/**
 * Hosted mode's store against a real Postgres. The bucket is the in-memory fake, and the S3 adapter is checked
 * against a server that answers as a bucket does.
 */
import { startTestDatabase } from 'basalt-server/test'
import type { TestDatabase } from 'basalt-server/test'
import { revOf, sceneHash, serialiseDrawing, workspaceConformance } from 'basalt-ui-draw/core'
import type { DrawingFile, Rev, SaveResult, Workspace } from 'basalt-ui-draw/core'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import { createDatabase } from '../src/db/client.ts'
import type { Database } from '../src/db/client.ts'
import { createFakeObjectStore, createS3ObjectStore } from '../src/store/object-store.ts'
import { previewFolder } from '../src/store/keys.ts'
import { createServerPreviews } from '../src/store/previews.ts'
import {
  MAX_ACCOUNT_BYTES,
  MAX_DRAWINGS,
  MAX_DRAWING_BYTES,
  MAX_FOLDERS,
  purgeAccount,
  usage,
} from '../src/store/quota.ts'
import { HISTORY_KEPT, createServerWorkspace } from '../src/store/server-workspace.ts'
import { sweep } from '../src/store/sweep.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR

let database: TestDatabase
let store: Database

beforeAll(async () => {
  database = await startTestDatabase()
  store = createDatabase(database.url, 5)
  await store.migrate()
})

afterAll(async () => {
  await store?.close()
  await database?.stop()
})

/** One account with its own bucket and a clock the test moves. */
function account(accountId: string = randomUUID()) {
  let offset = 0
  const clock = () => Date.now() + offset
  const objects = createFakeObjectStore(clock)
  const errors: unknown[][] = []
  const log = { error: (...record: unknown[]) => void errors.push(record) }
  const open = (id: string) =>
    createServerWorkspace({ db: store.db, objects, accountId: id, clock, log })
  return {
    errors,
    accountId,
    objects,
    clock,
    open,
    workspace: open(accountId),
    previews: createServerPreviews({ db: store.db, objects, accountId }),
    advance: (ms: number) => {
      offset += ms
    },
    sweep: () => sweep({ db: store.db, objects, clock }),
    keys: async (prefix = '') => (await objects.list(prefix)).map((object) => object.key),
  }
}

function drawing(text: string): DrawingFile {
  return {
    type: 'excalidraw',
    version: 2,
    elements: [
      {
        id: 'a',
        type: 'text',
        x: 0,
        y: 0,
        width: 10,
        height: 10,
        version: 1,
        versionNonce: text.length,
        isDeleted: false,
        text,
      },
    ],
  }
}

const sizeOf = (doc: DrawingFile) => new TextEncoder().encode(serialiseDrawing(doc)).length

/** A drawing of exactly `bytes` bytes. */
function sized(bytes: number, fill = 'x'): DrawingFile {
  // The nonce is the text's length, so measure with a text that has as many digits.
  const guess = bytes - sizeOf(drawing(''))
  return drawing(fill.repeat(guess - (sizeOf(drawing(fill.repeat(guess))) - bytes)))
}

const revFor = (doc: DrawingFile) => revOf(serialiseDrawing(doc))

async function saved(
  workspace: Workspace,
  id: string,
  doc: DrawingFile,
  base: Rev | null = null,
): Promise<Rev> {
  const result = await workspace.save(id, doc, base)
  if (!result.ok) throw new Error(`a conflict on ${id}`)
  return result.rev
}

const rowsOf = async (accountId: string) => {
  const rows = await store.db.execute(sql`
    select (select count(*)::int from basalt_ui_draw.drawing where account_id = ${accountId}) as drawing,
      (select count(*)::int from basalt_ui_draw.folder where account_id = ${accountId}) as folder,
      (select count(*)::int from basalt_ui_draw.revision r join basalt_ui_draw.drawing d on d.uid = r.drawing_uid
        where d.account_id = ${accountId}) as revision`)
  return { ...rows[0] }
}

describe('conformance', () => {
  const make = () => {
    const one = account()
    return { workspace: one.workspace, advanceDays: (n: number) => one.advance(n * DAY) }
  }
  for (const c of workspaceConformance(make, { snapshotOnOverwrite: true })) test(c.name, c.run)
})

test('two saves on one base give one revision and one conflict, and the loser leaves no object', async () => {
  for (let round = 0; round < 5; round++) {
    const one = account()
    const base = await saved(one.workspace, 'a.excalidraw', drawing('base'))
    const results: SaveResult[] = await Promise.all([
      one.workspace.save('a.excalidraw', drawing('left'), base),
      one.open(one.accountId).save('a.excalidraw', drawing('right!'), base),
    ])
    expect(results.filter((result) => result.ok)).toHaveLength(1)
    expect(await one.workspace.history('a.excalidraw')).toHaveLength(2)
    expect(await one.keys('drawings/')).toHaveLength(2)
  }
})

test('two creates of one id give one drawing and one conflict', async () => {
  const one = account()
  const results = await Promise.all([
    one.workspace.save('a.excalidraw', drawing('left'), null),
    one.workspace.save('a.excalidraw', drawing('right!'), null),
  ])
  expect(results.filter((result) => result.ok)).toHaveLength(1)
  expect(await one.keys('drawings/')).toHaveLength(1)
})

test('a failed put fails the save and leaves the row as it was', async () => {
  const one = account()
  const base = await saved(one.workspace, 'a.excalidraw', drawing('kept'))
  one.objects.failNextPut()
  await expect(one.workspace.save('a.excalidraw', drawing('lost!'), base)).rejects.toThrow(
    'put failed',
  )
  expect((await one.workspace.read('a.excalidraw')).rev).toBe(base)
  expect(await one.workspace.history('a.excalidraw')).toHaveLength(1)
})

test('a drawing that returns to an earlier content lists that revision once and keeps one object', async () => {
  const one = account()
  const first = await saved(one.workspace, 'a.excalidraw', drawing('one'))
  const second = await saved(one.workspace, 'a.excalidraw', drawing('three'), first)
  await saved(one.workspace, 'a.excalidraw', drawing('one'), second)
  const history = await one.workspace.history('a.excalidraw')
  expect(history.map((entry) => entry.rev)).toEqual([first, second])
  expect(await one.keys('drawings/')).toHaveLength(2)
})

test('an account sees only its own drawings', async () => {
  const one = account()
  const other = one.open(randomUUID())
  await saved(one.workspace, 'a.excalidraw', drawing('mine'))
  expect((await other.list()).drawings).toEqual([])
  await expect(other.read('a.excalidraw')).rejects.toMatchObject({ code: 'not-found' })
  await expect(other.trash('a.excalidraw')).rejects.toMatchObject({ code: 'not-found' })
  await saved(other, 'a.excalidraw', drawing('theirs'))
  expect((await one.workspace.read('a.excalidraw')).doc).toEqual(drawing('mine'))
})

test('the drawing after the last allowed one is refused, also when two race for the last place', async () => {
  const one = account()
  for (let index = 0; index < MAX_DRAWINGS - 1; index++) {
    await saved(one.workspace, `d${index}.excalidraw`, drawing('x'))
  }
  const results = await Promise.allSettled([
    one.workspace.save('left.excalidraw', drawing('x'), null),
    one.workspace.save('right.excalidraw', drawing('x'), null),
  ])
  expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
  expect(await usage(store.db, one.accountId)).toMatchObject({ drawings: MAX_DRAWINGS })
  expect(await one.keys('drawings/')).toHaveLength(MAX_DRAWINGS)

  const refused = one.workspace.save('more.excalidraw', drawing('x'), null)
  await expect(refused).rejects.toMatchObject({
    code: 'quota',
    message: expect.stringContaining(`at most ${MAX_DRAWINGS} drawings`),
  })
  // A trashed drawing still holds its place until it is purged.
  await one.workspace.trash('d0.excalidraw')
  await expect(one.workspace.save('more.excalidraw', drawing('x'), null)).rejects.toMatchObject({
    code: 'quota',
  })
})

test('a drawing over the size of one drawing is refused', async () => {
  const one = account()
  await saved(one.workspace, 'fits.excalidraw', sized(MAX_DRAWING_BYTES))
  await expect(
    one.workspace.save('big.excalidraw', sized(MAX_DRAWING_BYTES + 1), null),
  ).rejects.toMatchObject({
    code: 'quota',
    message: expect.stringContaining(`one drawing is at most ${MAX_DRAWING_BYTES} bytes`),
  })
  expect(await one.keys('drawings/')).toHaveLength(1)
})

test('a save that takes the account past its bytes is refused, and one that shrinks is not', async () => {
  const one = account()
  const full = Math.floor(MAX_ACCOUNT_BYTES / MAX_DRAWING_BYTES)
  const big = sized(MAX_DRAWING_BYTES)
  let base = ''
  for (let index = 0; index < full; index++) {
    base = await saved(one.workspace, `d${index}.excalidraw`, big)
  }
  const left = MAX_ACCOUNT_BYTES - full * MAX_DRAWING_BYTES
  if (left > 0) await saved(one.workspace, 'rest.excalidraw', sized(left))
  expect((await usage(store.db, one.accountId)).bytes).toBe(MAX_ACCOUNT_BYTES)
  await expect(one.workspace.save('more.excalidraw', drawing('x'), null)).rejects.toMatchObject({
    code: 'quota',
    message: expect.stringContaining(`at most ${MAX_ACCOUNT_BYTES} bytes`),
  })
  await saved(one.workspace, `d${full - 1}.excalidraw`, drawing('smaller'), base)
})

test('a preview reads back with the format it was put with, one per scene', async () => {
  const one = account()
  const png = new Uint8Array([1, 2, 3])
  const rev = await saved(one.workspace, 'a.excalidraw', drawing('0'))
  await one.previews.put('a.excalidraw', rev, 'image/png', png, 2)
  expect(await one.previews.get('a.excalidraw', rev)).toMatchObject({ format: 2 })

  await one.previews.put('a.excalidraw', rev, 'image/png', png)
  expect((await one.previews.get('a.excalidraw', rev))?.format).toBeUndefined()
  expect(await one.keys('previews/')).toHaveLength(1)
})

test('the save after the last kept revision prunes the first one, with its object and preview', async () => {
  const one = account()
  const png = new Uint8Array([1, 2, 3])
  const first = await saved(one.workspace, 'a.excalidraw', drawing('0'))
  await one.previews.put('a.excalidraw', first, 'image/png', png)
  await one.previews.put('a.excalidraw', sceneHash(drawing('0')), 'image/svg+xml', png)
  let base = first
  for (let index = 1; index < HISTORY_KEPT; index++) {
    base = await saved(one.workspace, 'a.excalidraw', drawing('x'.repeat(index + 1)), base)
  }
  await one.previews.put('a.excalidraw', base, 'image/png', png)
  expect(await one.keys('previews/')).toHaveLength(3)

  await saved(one.workspace, 'a.excalidraw', drawing('y'.repeat(HISTORY_KEPT + 1)), base)
  const history = await one.workspace.history('a.excalidraw')
  expect(history).toHaveLength(HISTORY_KEPT)
  expect(history.map((entry) => entry.rev)).not.toContain(first)
  await expect(one.workspace.readRevision('a.excalidraw', first)).rejects.toMatchObject({
    code: 'not-found',
  })
  expect(await one.keys('drawings/')).toHaveLength(HISTORY_KEPT)
  expect(await one.previews.get('a.excalidraw', first)).toBeNull()
  expect(await one.previews.get('a.excalidraw', sceneHash(drawing('0')))).toBeNull()
  expect(await one.previews.get('a.excalidraw', base)).not.toBeNull()
})

test('a preview comes back as it was put, one per scene, and at most 2 MB', async () => {
  const one = account()
  const bytes = new Uint8Array([4, 5, 6])
  const rev = await saved(one.workspace, 'a.excalidraw', drawing('a'))
  await one.previews.put('a.excalidraw', rev, 'image/png', bytes)
  expect(await one.previews.get('a.excalidraw', rev)).toEqual({ type: 'image/png', bytes })
  await one.previews.put('a.excalidraw', rev, 'image/svg+xml', bytes)
  expect(await one.previews.get('a.excalidraw', rev)).toEqual({ type: 'image/svg+xml', bytes })
  expect(await one.keys('previews/')).toHaveLength(1)
  expect(await one.previews.get('b.excalidraw', rev)).toBeNull()
  expect(await one.previews.get('a.excalidraw', '../x')).toBeNull()
  await expect(
    one.previews.put('a.excalidraw', rev, 'image/png', new Uint8Array(2_097_153)),
  ).rejects.toMatchObject({ code: 'quota' })
})

test('a preview for a revision the drawing does not have is refused, also from another account', async () => {
  const one = account()
  const png = new Uint8Array([1])
  const rev = await saved(one.workspace, 'a.excalidraw', drawing('a'))
  await expect(one.previews.put('a.excalidraw', 'ab12', 'image/png', png)).rejects.toMatchObject({
    code: 'not-found',
  })
  await expect(one.previews.put('b.excalidraw', rev, 'image/png', png)).rejects.toMatchObject({
    code: 'not-found',
  })
  const stranger = createServerPreviews({
    db: store.db,
    objects: one.objects,
    accountId: randomUUID(),
  })
  await expect(stranger.put('a.excalidraw', rev, 'image/png', png)).rejects.toMatchObject({
    code: 'not-found',
  })
  expect(await one.keys('previews/')).toEqual([])
  await one.previews.put('a.excalidraw', sceneHash(drawing('a')), 'image/png', png)
  expect(await one.keys('previews/')).toHaveLength(1)
})

test('the folder after the last allowed one is refused, by mkdir and by a move, also when two race', async () => {
  const one = account()
  for (let index = 0; index < MAX_FOLDERS - 1; index++) await one.workspace.mkdir(`f${index}`)
  const raced = await Promise.allSettled([
    one.workspace.mkdir('left'),
    one.workspace.mkdir('right'),
  ])
  expect(raced.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
  expect((await rowsOf(one.accountId))['folder']).toBe(MAX_FOLDERS)

  await expect(one.workspace.mkdir('more')).rejects.toMatchObject({
    code: 'quota',
    message: expect.stringContaining(`at most ${MAX_FOLDERS}`),
  })
  await one.workspace.mkdir('f0')
  await saved(one.workspace, 'a.excalidraw', drawing('a'))
  await expect(one.workspace.move('a.excalidraw', 'new/a.excalidraw')).rejects.toMatchObject({
    code: 'quota',
  })
  expect((await one.workspace.read('a.excalidraw')).rev).toBe(await revFor(drawing('a')))
  await one.workspace.move('a.excalidraw', 'f0/a.excalidraw')
  expect((await rowsOf(one.accountId))['folder']).toBe(MAX_FOLDERS)
})

test('the sweep removes old orphans and due trash, and nothing a revision names', async () => {
  const one = account()
  const live = await saved(one.workspace, 'live.excalidraw', drawing('live'))
  await saved(one.workspace, 'gone.excalidraw', drawing('gone!'))
  await one.previews.put('live.excalidraw', live, 'image/png', new Uint8Array([1]))
  await one.objects.put(
    `${await previewFolder(one.accountId, 'live.excalidraw')}dead.png`,
    new Uint8Array([1]),
  )
  await one.workspace.trash('gone.excalidraw')
  await one.objects.put(`drawings/${one.accountId}/x/old.excalidraw`, new Uint8Array([1]))
  one.advance(24 * HOUR)
  await one.objects.put(`drawings/${one.accountId}/x/young.excalidraw`, new Uint8Array([1]))
  one.advance(HOUR)

  expect(await one.sweep()).toEqual({ drawings: 0, objects: 1, previews: 1 })
  const keys = await one.keys()
  expect(keys).toContain(`drawings/${one.accountId}/x/young.excalidraw`)
  expect(keys).not.toContain(`drawings/${one.accountId}/x/old.excalidraw`)
  expect(await one.previews.get('live.excalidraw', live)).not.toBeNull()

  one.advance(30 * DAY)
  // Drawings of other cases' accounts are due too by now; their objects are in their own fakes.
  expect((await one.sweep()).drawings).toBeGreaterThanOrEqual(1)
  expect(await rowsOf(one.accountId)).toEqual({ drawing: 1, folder: 0, revision: 1 })
  expect(await one.keys('drawings/')).toHaveLength(1)
  expect((await one.workspace.read('live.excalidraw')).rev).toBe(live)
})

test('purging an account leaves no row and no object of it, and every other account whole', async () => {
  const one = account()
  const otherId = randomUUID()
  const other = one.open(otherId)
  const otherPreviews = createServerPreviews({
    db: store.db,
    objects: one.objects,
    accountId: otherId,
  })
  for (const [workspace, previews] of [
    [one.workspace, one.previews],
    [other, otherPreviews],
  ] as const) {
    const rev = await saved(workspace, 'f/a.excalidraw', drawing('a'))
    await previews.put('f/a.excalidraw', rev, 'image/png', new Uint8Array([1]))
    await workspace.mkdir('empty')
    await saved(workspace, 'b.excalidraw', drawing('b'))
    await workspace.trash('b.excalidraw')
  }

  const deps = { db: store.db, objects: one.objects }
  await purgeAccount(deps, one.accountId)
  await purgeAccount(deps, one.accountId)
  expect(await rowsOf(one.accountId)).toEqual({ drawing: 0, folder: 0, revision: 0 })
  expect((await one.keys()).filter((key) => key.includes(one.accountId))).toEqual([])
  expect(await rowsOf(otherId)).toEqual({ drawing: 2, folder: 1, revision: 2 })
  expect((await one.keys()).filter((key) => key.includes(otherId))).toHaveLength(3)
  expect((await other.read('f/a.excalidraw')).rev).toBe(await revFor(drawing('a')))
})

test('the S3 adapter addresses the bucket by path, under the prefix, and reads a missing object as null', async () => {
  const bucket = new Map<string, Uint8Array>()
  const headers: string[] = []
  const xml = (body: string, status = 200) =>
    new Response(`<?xml version="1.0" encoding="UTF-8"?>${body}`, {
      status,
      headers: { 'content-type': 'application/xml' },
    })
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const url = new URL(request.url)
      headers.push(...request.headers.keys())
      const key = url.pathname.replace(/^\/bkt\/?/, '')
      if (url.searchParams.get('list-type') === '2') {
        const prefix = url.searchParams.get('prefix') ?? ''
        const all = [...bucket.keys()].filter((name) => name.startsWith(prefix)).toSorted()
        // One object a page, to walk the continuation.
        const at = Number(url.searchParams.get('continuation-token') ?? '0')
        const more = at + 1 < all.length
        const contents = all
          .slice(at, at + 1)
          .map(
            (name) =>
              `<Contents><Key>${name}</Key><LastModified>2026-01-02T03:04:05.000Z</LastModified></Contents>`,
          )
          .join('')
        return xml(
          `<ListBucketResult>${contents}<IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${at + 1}</NextContinuationToken>` : ''}</ListBucketResult>`,
        )
      }
      if (request.method === 'PUT') {
        bucket.set(key, new Uint8Array(await request.arrayBuffer()))
        return new Response(null, { headers: { etag: '"e"' } })
      }
      if (request.method === 'DELETE') {
        bucket.delete(key)
        return new Response(null, { status: 204 })
      }
      const found = bucket.get(key)
      return found === undefined
        ? xml('<Error><Code>NoSuchKey</Code><Message>no</Message></Error>', 404)
        : new Response(found)
    },
  })
  try {
    const objects = createS3ObjectStore({
      endpoint: server.url.origin,
      region: 'test-region',
      bucket: 'bkt',
      keyId: 'id',
      appKey: 'key',
      prefix: 'draw/prod/',
    })
    const bytes = new TextEncoder().encode('scene ü')
    await objects.put('drawings/a/1', bytes)
    await objects.put('drawings/a/2', bytes)
    expect([...bucket.keys()]).toEqual(['draw/prod/drawings/a/1', 'draw/prod/drawings/a/2'])
    expect(await objects.get('drawings/a/1')).toEqual(bytes)
    expect(await objects.get('drawings/a/3')).toBeNull()
    const modifiedAt = Date.parse('2026-01-02T03:04:05.000Z')
    expect(await objects.list('drawings/a/')).toEqual([
      { key: 'drawings/a/1', modifiedAt },
      { key: 'drawings/a/2', modifiedAt },
    ])
    await objects.delete('drawings/a/1')
    expect([...bucket.keys()]).toEqual(['draw/prod/drawings/a/2'])
    // Backblaze refuses these.
    expect(headers.filter((name) => name.startsWith('x-amz-checksum'))).toEqual([])
    expect(headers).not.toContain('x-amz-sdk-checksum-algorithm')
  } finally {
    await server.stop(true)
  }
})

test('a sweep that purges the last drawing still deletes its object', async () => {
  await store.db.execute(sql`delete from basalt_ui_draw.drawing`)
  const one = account()
  await saved(one.workspace, 'last.excalidraw', drawing('last'))
  await one.workspace.trash('last.excalidraw')
  one.advance(31 * DAY)
  expect(await one.sweep()).toEqual({ drawings: 1, objects: 1, previews: 0 })
  expect(await one.keys()).toEqual([])
})

test('a sweep on a revision table with no row deletes nothing and fails', async () => {
  await store.db.execute(sql`delete from basalt_ui_draw.drawing`)
  const one = account()
  await one.objects.put(`drawings/${one.accountId}/x/old.excalidraw`, new Uint8Array([1]))
  await one.objects.put(`previews/${one.accountId}/x/old.png`, new Uint8Array([1]))
  expect(await one.sweep()).toEqual({ drawings: 0, objects: 0, previews: 0 })
  one.advance(25 * HOUR)
  await expect(one.sweep()).rejects.toThrow('no row')
  expect(await one.keys()).toHaveLength(2)
})

test('a save whose prune fails answers ok and logs once', async () => {
  const one = account()
  let base = await saved(one.workspace, 'a.excalidraw', drawing('0'))
  for (let index = 1; index < HISTORY_KEPT; index++) {
    base = await saved(one.workspace, 'a.excalidraw', drawing('x'.repeat(index + 1)), base)
  }
  one.objects.list = async () => {
    throw new Error('the list failed')
  }
  const last = drawing('y'.repeat(HISTORY_KEPT + 1))
  expect(await one.workspace.save('a.excalidraw', last, base)).toMatchObject({ ok: true })
  expect(one.errors).toEqual([['history prune failed', { error: new Error('the list failed') }]])
})

test('put and get of a bucket that never answers reject within the limits', async () => {
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: () => new Promise<Response>(() => {}),
  })
  try {
    const objects = createS3ObjectStore({
      endpoint: server.url.origin,
      region: 'test-region',
      bucket: 'bkt',
      keyId: 'id',
      appKey: 'key',
      prefix: '',
      limits: { connectionMs: 100, requestMs: 200, socketMs: 150 },
    })
    await expect(objects.put('a', new Uint8Array([1]))).rejects.toMatchObject({
      name: 'TimeoutError',
    })
    await expect(objects.get('a')).rejects.toMatchObject({ name: 'TimeoutError' })
  } finally {
    await server.stop(true)
  }
}, 10_000)
