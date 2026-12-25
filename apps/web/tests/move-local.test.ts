import { createMemoryWorkspace, WorkspaceError } from 'basalt-ui-draw/core'
import type { DrawingFile, Workspace } from 'basalt-ui-draw/core'
import { describe, expect, test } from 'bun:test'
import {
  moveLocalToAccount,
  neverOffer,
  offerAtNextSignIn,
  shouldOffer,
} from '../src/lib/move-local'
import type { OfferStorage } from '../src/lib/move-local'
import { earlierSampleDrawings, sampleDrawings } from '../src/samples'

const doc = (source: string): DrawingFile => ({
  type: 'excalidraw',
  version: 2,
  source,
  elements: [],
  appState: {},
  files: {},
})

async function workspaceWith(drawings: Record<string, string>): Promise<Workspace> {
  const workspace = createMemoryWorkspace()
  for (const [id, source] of Object.entries(drawings)) await workspace.save(id, doc(source), null)
  return workspace
}

const idsOf = async (workspace: Workspace) =>
  (await workspace.list()).drawings.map((entry) => entry.id)

const THREE = { 'a.excalidraw': 'a', 'plans/b.excalidraw': 'b', 'plans/c.excalidraw': 'c' }

describe('moveLocalToAccount', () => {
  test('copies every drawing under its path and keeps the browser’s', async () => {
    const local = await workspaceWith(THREE)
    const remote = createMemoryWorkspace()
    const progress: string[] = []

    const result = await moveLocalToAccount(local, remote, (done, total) =>
      progress.push(`${done}/${total}`),
    )

    expect(result).toEqual({ moved: Object.keys(THREE), failed: [] })
    expect(await idsOf(remote)).toEqual(Object.keys(THREE))
    expect((await remote.read('plans/b.excalidraw')).doc.source).toBe('b')
    expect(progress).toEqual(['1/3', '2/3', '3/3'])
    expect(await idsOf(local)).toEqual(Object.keys(THREE))
  })

  test('reports a conflict and a full quota and copies the rest', async () => {
    const local = await workspaceWith(THREE)
    const account = await workspaceWith({ 'a.excalidraw': 'another' })
    const quota = 'an account keeps at most 200 drawings, the trash included: it has 200'
    const remote: Workspace = {
      ...account,
      save: (id, content, base) =>
        id === 'plans/b.excalidraw'
          ? Promise.reject(new WorkspaceError('quota', quota))
          : account.save(id, content, base),
    }

    const result = await moveLocalToAccount(local, remote)

    expect(result.moved).toEqual(['plans/c.excalidraw'])
    expect(result.failed).toEqual([
      { id: 'a.excalidraw', message: 'The account already has another drawing here.' },
      { id: 'plans/b.excalidraw', message: quota },
    ])
    expect((await account.read('a.excalidraw')).doc.source).toBe('another')
    expect(await idsOf(local)).toEqual(Object.keys(THREE))
  })

  test('leaves out old and new samples nobody changed, whichever browser built them', async () => {
    const local = createMemoryWorkspace()
    for (const { id, doc: sample } of [...sampleDrawings(), ...earlierSampleDrawings()]) {
      await local.save(id, sample, null)
    }
    const [edited] = sampleDrawings()
    if (edited === undefined) throw new Error('no sample')
    const { rev } = await local.read(edited.id)
    const moved = edited.doc.elements.map((element) => ({ ...element, x: 7 }))
    await local.save(edited.id, { ...edited.doc, elements: moved }, rev)

    const result = await moveLocalToAccount(local, createMemoryWorkspace())

    expect(result).toEqual({ moved: [edited.id], failed: [] })
  })

  test('a drawing the account already holds unchanged counts as moved', async () => {
    const local = await workspaceWith({ 'a.excalidraw': 'a' })
    const remote = await workspaceWith({ 'a.excalidraw': 'a' })

    expect(await moveLocalToAccount(local, remote)).toEqual({
      moved: ['a.excalidraw'],
      failed: [],
    })
  })
})

describe('the offer', () => {
  const memory = (): OfferStorage => {
    const values = new Map<string, string>()
    return {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => void values.set(key, value),
    }
  }

  test('Not now asks again at the next sign-in, Never does not', () => {
    const storage = memory()
    const first = { id: 'u', sessionId: 's1' }
    const second = { id: 'u', sessionId: 's2' }
    expect(shouldOffer(storage, first)).toBe(true)
    offerAtNextSignIn(storage, first)
    expect(shouldOffer(storage, first)).toBe(false)
    expect(shouldOffer(storage, second)).toBe(true)
    neverOffer(storage, second)
    expect(shouldOffer(storage, { id: 'u', sessionId: 's3' })).toBe(false)
  })
})
