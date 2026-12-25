// The 200 writes of the live spike (docs/spikes/live.md), against the editor's own merge: 100 strokes
// in the editor strictly alternating with 100 writes to the stored file, each file write landing while a stroke
// is in progress. The editor is a fake that holds elements; reconcileElements and restoreElements are the real ones.
import '../setup/dom'
import { describe, expect, test } from 'bun:test'
import { act, render } from '@testing-library/react'
import { createElement } from 'react'
import { applyOps } from '../../src/core/index.js'
import type { DrawingElement, DrawingFile, DrawingOp } from '../../src/core/index.js'
import type { SaveEngine, UseAutosave } from '../../src/react/save/use-autosave.js'
import { EVENT_MS } from '../setup/budget'
import { Host, ID, ManualClock, docOf, fakeApi, seeded } from './save-support.js'

const STROKES = 100

const { CaptureUpdateAction, reconcileElements, restoreElements, serializeAsJSON } =
  await import('@excalidraw/excalidraw')
const engine = {
  CaptureUpdateAction,
  reconcileElements,
  restoreElements,
  serializeAsJSON,
  exportScene: async () => new Blob(['png']),
} as unknown as SaveEngine

/** Seeded, so a failure replays. */
function randomOf(seed: number): () => number {
  let state = seed
  return () => {
    state = (Math.imul(state, 48_271) >>> 0) % 2_147_483_647
    return state / 2_147_483_647
  }
}

const random = randomOf(1)

function applied(doc: DrawingFile, op: DrawingOp): DrawingFile {
  const result = applyOps(doc, [op], { random })
  if (!result.ok) throw new Error(result.errors.map((e) => e.message).join(', '))
  return result.doc
}

const rectangle = (id: string, x: number): DrawingOp => ({
  op: 'add',
  type: 'rectangle',
  id,
  x,
  y: 0,
  width: 40,
  height: 30,
})

async function until(done: () => boolean): Promise<void> {
  const deadline = performance.now() + EVENT_MS
  while (!done()) {
    if (performance.now() > deadline) throw new Error(`not within ${EVENT_MS} ms`)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  }
}

describe('200 interleaved writes', () => {
  test('lose 0 elements on the canvas and in the file', async () => {
    const { inner, rev, doc } = await seeded()
    const editor = fakeApi()
    const clock = new ManualClock()
    const into: { current: UseAutosave | null } = { current: null }
    render(
      createElement(Host, {
        workspace: inner,
        api: editor.api,
        initial: { doc, rev },
        clock,
        engine,
        into,
        live: true,
      }),
    )
    const scene = () => editor.elements()
    const find = (id: string) => scene().find((e) => e.id === id)

    const human: string[] = []
    const agent: string[] = []
    const moved = new Map<string, number>()
    let writes = 0

    /** The agent: read, change, save against the rev it read. Even writes add, odd ones move a human element. */
    const agentWrite = async (index: number): Promise<void> => {
      const current = await inner.read(ID)
      let op: DrawingOp
      if (index % 2 === 0) {
        const id = `agent-${index}`
        op = rectangle(id, 1000 + index)
        agent.push(id)
      } else {
        const id = human[Math.floor(random() * human.length)]!
        op = { op: 'move', ids: [id], dx: 10, dy: 0 }
      }
      const next = applied(current.doc, op)
      const saved = await inner.save(ID, next, current.rev)
      if (!saved.ok) throw new Error(`agent write ${index} conflicted`)
      writes += 1
      const id = op.op === 'move' ? op.ids[0]! : (op as { id: string }).id
      const x = next.elements.find((e) => e.id === id)!.x
      if (op.op === 'move') moved.set(id, x)
      await until(() => find(id)?.x === x)
    }

    for (let i = 0; i < STROKES; i++) {
      const id = `human-${i}`
      const stroke = applied(docOf(), rectangle(id, i)).elements[0] as DrawingElement
      // pointer down: the element being drawn is in the scene and named by appState.newElement
      await act(async () => editor.edit([...scene(), stroke], { newElement: stroke }))
      if (i > 0) await agentWrite(i - 1)
      // pointer up
      const done = { ...stroke, width: 60, version: stroke.version + 1 }
      await act(async () =>
        editor.edit(
          scene().map((e) => (e.id === id ? done : e)),
          { newElement: null },
        ),
      )
      human.push(id)
      writes += 1
      await act(async () => clock.advance(1500))
      await until(() => into.current?.state.kind === 'saved')
    }
    await agentWrite(STROKES - 1)
    await act(async () => clock.advance(1500))
    await until(() => into.current?.state.kind === 'saved')

    const stored = (await inner.read(ID)).doc.elements.filter((e) => !e.isDeleted)
    const onCanvas = scene().filter((e) => !e.isDeleted)
    const all = [...human, ...agent]
    expect(writes).toBe(2 * STROKES)
    expect(all).toHaveLength(150)
    expect(all.filter((id) => !onCanvas.some((e) => e.id === id))).toEqual([])
    expect(all.filter((id) => !stored.some((e) => e.id === id))).toEqual([])
    expect(moved.size).toBeGreaterThan(20)
    for (const [id, x] of moved) {
      expect(find(id)?.x).toBe(x)
      expect(stored.find((e) => e.id === id)?.x).toBe(x)
    }
  })
})
