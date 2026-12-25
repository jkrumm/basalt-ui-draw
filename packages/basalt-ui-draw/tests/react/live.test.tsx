import '../setup/dom'
import { afterEach, describe, expect, test } from 'bun:test'
import { act, cleanup, render, within } from '@testing-library/react'
import type { Change, DrawingElement, Workspace } from '../../src/core/index.js'
import type { SaveEngine, UseAutosave } from '../../src/react/save/use-autosave.js'
import { spied } from './support.js'
import { Host, ID, ManualClock, docOf, el, fakeApi, fakeEngine, seeded } from './save-support.js'

afterEach(() => {
  cleanup()
})

const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 3)))
}

const ids = (elements: readonly { id: string }[]): string[] => elements.map((e) => e.id).toSorted()

async function open(
  options: {
    workspace?: (inner: Workspace) => Workspace
    before?: DrawingElement[]
    engine?: SaveEngine
    /** The page colour the drawing is opened with. */
    page?: string
  } = {},
) {
  const appState = options.page === undefined ? {} : { viewBackgroundColor: options.page }
  const { inner, rev, doc } = await seeded({ ...docOf(), appState })
  // stored after the read that opens the drawing and before the editor watches it
  if (options.before !== undefined) await inner.save(ID, docOf(...options.before), rev)
  const spy = spied(inner)
  const workspace = options.workspace?.(spy.workspace) ?? spy.workspace
  const editor = fakeApi()
  editor.load({ appState: { viewBackgroundColor: options.page ?? 'transparent' } })
  let scenes = 0
  const updateScene = editor.api.updateScene.bind(editor.api)
  editor.api.updateScene = (scene) => {
    scenes += 1
    updateScene(scene)
  }
  const clock = new ManualClock()
  const into: { current: UseAutosave | null } = { current: null }
  const props = {
    workspace,
    initial: { doc, rev },
    clock,
    engine: options.engine ?? fakeEngine().engine,
    into,
  }
  render(<Host {...props} api={editor.api} live toasts />)
  await settle()
  /** Another writer adds elements to what is stored. */
  const write = async (...elements: DrawingElement[]): Promise<void> => {
    const current = await inner.read(ID)
    const next = { ...current.doc, elements: [...current.doc.elements, ...elements] }
    const saved = await inner.save(ID, next, current.rev)
    if (!saved.ok) throw new Error('the other writer must not conflict')
  }
  /** Another writer changes the page colour alone. */
  const paint = async (viewBackgroundColor: string): Promise<void> => {
    const current = await inner.read(ID)
    const next = { ...current.doc, appState: { viewBackgroundColor } }
    const saved = await inner.save(ID, next, current.rev)
    if (!saved.ok) throw new Error('the other writer must not conflict')
  }
  const shown = (): unknown =>
    (editor.api.getAppState() as { viewBackgroundColor?: string }).viewBackgroundColor
  const storedPage = async (): Promise<unknown> =>
    (await inner.read(ID)).doc.appState?.['viewBackgroundColor']
  const saves = (): number => spy.calls.filter((call) => call.startsWith('save(')).length
  const state = (): string => into.current?.state.kind ?? 'none'
  const edit = async (elements: DrawingElement[]): Promise<void> => {
    await act(async () => editor.edit(elements))
  }
  const debounce = async (): Promise<void> => {
    await act(async () => clock.advance(1500))
    await settle()
  }
  return {
    inner,
    editor,
    write,
    paint,
    shown,
    storedPage,
    saves,
    state,
    edit,
    debounce,
    scenes: () => scenes,
  }
}

describe('live view', () => {
  test('a write reaches updateScene within 2000 ms, with a toast and no save of its own', async () => {
    const t = await open()
    const started = performance.now()
    await act(async () => t.write(el('agent')))
    while (t.scenes() === 0 && performance.now() - started < 2000) await settle()
    expect(t.scenes()).toBe(1)
    expect(performance.now() - started).toBeLessThan(2000)
    expect(ids(t.editor.elements())).toEqual(['agent'])
    expect(t.state()).toBe('saved')
    await t.debounce()
    expect(t.saves()).toBe(0)
    expect(within(document.body).getByText('Another writer changed this drawing')).not.toBeNull()
  })

  test.each([
    { from: undefined, to: '#ffec99', shown: '#ffec99' },
    { from: '#ffec99', to: '#ffffff', shown: 'transparent' },
  ])(
    "another writer's page colour $to arrives, and the next element edit keeps it",
    async ({ from, to, shown }) => {
      const t = await open(from === undefined ? {} : { page: from })
      await act(async () => t.paint(to))
      await settle()
      expect(t.shown()).toBe(shown)
      expect(t.state()).toBe('saved')
      await t.debounce()
      expect(t.saves()).toBe(0)
      await t.edit([el('mine')])
      await t.debounce()
      expect(t.saves()).toBe(1)
      expect(await t.storedPage()).toBe(to)
    },
  )

  test("a colour changed here wins over another writer's", async () => {
    const t = await open()
    await act(async () => t.editor.edit([], { viewBackgroundColor: '#a5d8ff' }))
    await act(async () => t.paint('#ffec99'))
    await settle()
    expect(t.shown()).toBe('#a5d8ff')
    await t.debounce()
    expect(await t.storedPage()).toBe('#a5d8ff')
  })

  test("the editor's own save causes no updateScene", async () => {
    const t = await open()
    for (const version of [1, 2, 3]) {
      await t.edit([el('mine', { version })])
      await t.debounce()
    }
    expect(t.saves()).toBe(3)
    expect(t.scenes()).toBe(0)
    expect(t.state()).toBe('saved')
  })

  test('after a merge the next autosave saves without a conflict', async () => {
    const t = await open()
    await act(async () => t.write(el('agent')))
    await settle()
    await t.edit([...t.editor.elements(), el('mine')])
    await t.debounce()
    expect(t.state()).toBe('saved')
    expect(t.saves()).toBe(1)
    expect(ids((await t.inner.read(ID)).doc.elements)).toEqual(['agent', 'mine'])
  })

  test('unsaved local changes are merged and then saved on top of the other write', async () => {
    const t = await open()
    await t.edit([el('mine')])
    await act(async () => t.write(el('agent')))
    await settle()
    expect(ids(t.editor.elements())).toEqual(['agent', 'mine'])
    expect(t.state()).toBe('unsaved')
    await t.debounce()
    expect(t.state()).toBe('saved')
    expect(ids((await t.inner.read(ID)).doc.elements)).toEqual(['agent', 'mine'])
  })

  test('a save that finds the conflict before the change event is answered by the merge', async () => {
    let deliver: () => void = () => {}
    const t = await open({
      workspace: (inner) => ({
        ...inner,
        // the change event is held back until the test lets it go
        watch: (id, onChange) =>
          inner.watch(id, (change: Change) => {
            deliver = () => onChange(change)
          }),
      }),
    })
    await t.write(el('agent'))
    await t.edit([el('mine')])
    await t.debounce()
    expect(t.state()).toBe('conflict')
    await act(async () => deliver())
    await settle()
    expect(within(document.body).queryByText('This drawing changed elsewhere')).toBeNull()
    await t.debounce()
    expect(t.state()).toBe('saved')
    expect(ids((await t.inner.read(ID)).doc.elements)).toEqual(['agent', 'mine'])
  })

  test('a write stored before the watch started shows once', async () => {
    const t = await open({ before: [el('agent')] })
    expect(ids(t.editor.elements())).toEqual(['agent'])
    expect(t.scenes()).toBe(1)
  })

  test('a merge that throws leaves the base, so the next save cannot overwrite the other write', async () => {
    const t = await open({
      engine: {
        ...fakeEngine().engine,
        reconcileElements: () => {
          throw new Error('bad scene')
        },
      },
    })
    await act(async () => t.write(el('agent')))
    await settle()
    await t.edit([el('mine')])
    await t.debounce()
    expect(t.state()).toBe('conflict')
    expect(ids((await t.inner.read(ID)).doc.elements)).toEqual(['agent'])
  })

  test('a trashed drawing stays on the canvas as it is', async () => {
    const t = await open()
    await t.edit([el('mine')])
    await t.debounce()
    await act(async () => t.inner.trash(ID))
    await settle()
    expect(ids(t.editor.elements())).toEqual(['mine'])
    expect(t.scenes()).toBe(0)
  })
})
