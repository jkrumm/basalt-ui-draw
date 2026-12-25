import '../setup/dom'
import { afterEach, describe, expect, test } from 'bun:test'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'
import type { Workspace } from '../../src/core/index.js'
import type { SaveEngine, UseAutosave } from '../../src/react/save/use-autosave.js'
import { spied } from './support.js'
import {
  Host,
  ID,
  ManualClock,
  el,
  fakeApi,
  fakeEngine,
  recordingPreviews,
  seeded,
} from './save-support.js'

afterEach(() => {
  cleanup()
})

const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 3)))
}

/** A drawing open in an editor with one local element, while a second writer saved another one behind it. */
async function conflicted(engine: SaveEngine = fakeEngine().engine) {
  const { inner, rev, doc } = await seeded()
  const spy = spied(inner)
  const editor = fakeApi()
  const clock = new ManualClock()
  const into: { current: UseAutosave | null } = { current: null }
  render(
    <Host
      workspace={spy.workspace as Workspace}
      api={editor.api}
      initial={{ doc, rev }}
      clock={clock}
      engine={engine}
      previews={recordingPreviews()}
      toasts
      into={into}
    />,
  )
  await settle()

  const theirs = await inner.save(ID, { ...doc, elements: [el('remote', { x: 50 })] }, rev)
  if (!theirs.ok) throw new Error('the second writer must not conflict')

  await act(async () => {
    editor.edit([el('local', { x: 5 })])
    clock.advance(1500)
  })
  await settle()
  const saves = (): number => spy.calls.filter((call) => call.startsWith('save(')).length
  return { inner, editor, into, saves, clock, remoteRev: theirs.rev }
}

const ids = (elements: readonly { id: string }[]): string[] => elements.map((e) => e.id).toSorted()
const dialog = () => within(document.body)

describe('a conflict', () => {
  test('is shown, saves nothing more and keeps the local change', async () => {
    const t = await conflicted()
    expect(t.into.current?.state.kind).toBe('conflict')
    expect(dialog().getByText('This drawing changed elsewhere')).not.toBeNull()
    expect(t.saves()).toBe(1) // the one that found the conflict
    await act(async () => {
      t.editor.edit([el('local', { x: 6, version: 2 })])
    })
    await settle()
    expect(t.into.current?.state.kind).toBe('conflict')
    expect(dialog().getByText('This drawing changed elsewhere')).not.toBeNull()
    await act(async () => t.clock.advance(10_000))
    await settle()
    expect(t.saves()).toBe(1)
    expect(ids(t.editor.elements())).toEqual(['local'])
  })

  test('a merge that throws keeps the conflict and says why', async () => {
    const { engine } = fakeEngine()
    const failing = {
      ...engine,
      reconcileElements: () => {
        throw new Error('merge broke')
      },
    } as SaveEngine
    const t = await conflicted(failing)
    await act(async () => fireEvent.click(dialog().getByRole('button', { name: 'Merge' })))
    await settle()
    expect(t.into.current?.state.kind).toBe('conflict')
    expect(dialog().getByText('This drawing changed elsewhere')).not.toBeNull()
    expect(
      (await dialog().findAllByText('The conflict did not resolve: merge broke')).length,
    ).toBeGreaterThan(0)
  })

  test("Merge leaves both elements and saves once more, on the other side's rev", async () => {
    const t = await conflicted()
    await act(async () => fireEvent.click(dialog().getByRole('button', { name: 'Merge' })))
    await settle()
    expect(ids(t.editor.elements())).toEqual(['local', 'remote'])
    expect(t.saves()).toBe(2)
    expect(t.into.current?.state.kind).toBe('saved')
    expect(ids((await t.inner.read(ID)).doc.elements)).toEqual(['local', 'remote'])
    expect(dialog().queryByText('This drawing changed elsewhere')).toBeNull()
  })

  test('Keep mine leaves the local element, and the other side stays in the history', async () => {
    const t = await conflicted()
    await act(async () => fireEvent.click(dialog().getByRole('button', { name: 'Keep mine' })))
    await settle()
    expect(ids(t.editor.elements())).toEqual(['local'])
    expect(t.saves()).toBe(2)
    expect(ids((await t.inner.read(ID)).doc.elements)).toEqual(['local'])
    const history = await t.inner.history(ID)
    expect(history.map((entry) => entry.rev)).toContain(t.remoteRev)
  })

  test('Keep mine writes also when the edit was undone and the scene is the one first opened', async () => {
    const t = await conflicted()
    await act(async () => t.editor.edit([]))
    await act(async () => fireEvent.click(dialog().getByRole('button', { name: 'Keep mine' })))
    await settle()
    expect(t.saves()).toBe(2)
    expect(t.into.current?.state.kind).toBe('saved')
    expect((await t.inner.read(ID)).doc.elements).toEqual([])
  })

  test('Take theirs shows the other side and saves nothing', async () => {
    const t = await conflicted()
    await act(async () => fireEvent.click(dialog().getByRole('button', { name: 'Take theirs' })))
    await settle()
    expect(ids(t.editor.elements())).toEqual(['remote'])
    expect(t.saves()).toBe(1)
    expect(t.into.current?.state.kind).toBe('saved')
    expect((await t.inner.read(ID)).rev).toBe(t.remoteRev)
  })
})
