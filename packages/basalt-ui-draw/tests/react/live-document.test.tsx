import '../setup/dom'
import { afterAll, afterEach, describe, expect, mock, test } from 'bun:test'
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import type { DrawingElement, DrawingFile, Workspace } from '../../src/core/index.js'
import { useDrawActions } from '../../src/react/actions.js'
import type { DrawActions } from '../../src/react/actions.js'
import { DrawProvider } from '../../src/react/DrawProvider.js'
import { documentsOf, dropDocument } from '../../src/react/save/documents.js'
import type { SaveState } from '../../src/react/save/use-autosave.js'
import { ID, docOf, el, fakeEditor, fakeEngine, seeded } from './save-support.js'
import { storage } from './support.js'

// DrawDocument's own wiring of the live view, on an editor the test initialises by hand.

const editor = fakeEditor({ byHand: true })

const path = '../../src/react/canvas/engine.ts'
const original = { ...(await import('../../src/react/canvas/engine.js')) }
mock.module(path, () => ({
  ...original,
  loadEngine: async () => ({
    ...fakeEngine().engine,
    Excalidraw: editor.Excalidraw,
    FONT_FAMILY: { Nunito: 6, Excalifont: 5 },
  }),
}))
afterAll(() => {
  mock.module(path, () => original)
})

const { DrawDocument } = await import('../../src/react/DrawDocument.js')

afterEach(cleanup)

const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 3)))
}

describe('DrawDocument live view', () => {
  test('a write waits for the editor to have loaded initialData, then shows', async () => {
    const { inner, rev } = await seeded()
    const view = render(
      <DrawProvider workspace={inner} storage={storage}>
        <DrawDocument id={ID} />
      </DrawProvider>,
    )
    await waitFor(() => expect(view.queryByTestId('editor')).not.toBeNull())
    await act(async () => void (await inner.save(ID, docOf(el('agent')), rev)))
    await settle()
    expect(editor.current.elements()).toEqual([])
    await act(async () => editor.initialize())
    await settle()
    expect(editor.current.elements().map((e) => e.id)).toEqual(['agent'])
  })

  test('a drawing with elements is fitted once the editor loaded it, never past 100 %', async () => {
    const { inner, rev } = await seeded()
    await inner.save(ID, docOf(el('far', { x: 4000 })), rev)
    const view = render(
      <DrawProvider workspace={inner} storage={storage}>
        <DrawDocument id={ID} />
      </DrawProvider>,
    )
    await waitFor(() => expect(view.queryByTestId('editor')).not.toBeNull())
    await act(async () => editor.initialize())
    expect(editor.current.views).toEqual([
      {
        target: editor.current.elements(),
        fit: 'scale-down',
        animation: false,
        offsets: { ui: true },
      },
    ])
  })

  test('a drawing that is not there reports no save state and offers no Retry', async () => {
    const { inner } = await seeded()
    const states: string[] = []
    const onStatus = (state: SaveState): void => void states.push(state.kind)
    const view = render(
      <DrawProvider workspace={inner} storage={storage}>
        <DrawDocument id="nowhere.excalidraw" onStatus={onStatus} />
      </DrawProvider>,
    )
    await waitFor(() => expect(view.queryByText('The drawing did not open')).not.toBeNull())
    expect(states).toEqual(['closed'])
    expect(view.queryByRole('button', { name: 'Retry' })).toBeNull()
  })
})

const OTHER = 'notes/other.excalidraw'
const DIALOG = 'This drawing changed elsewhere'

/** A workspace whose connection can go; it writes down the element ids of each save it takes. */
function flaky(inner: Workspace) {
  const stored: string[][] = []
  const net = { up: true }
  const workspace: Workspace = {
    ...inner,
    watch: () => () => {}, // a write of another shows only when a save finds it
    read: async (id) => {
      if (!net.up) throw new Error('offline')
      return inner.read(id)
    },
    save: async (id, doc: DrawingFile, base) => {
      if (!net.up) throw new Error('offline')
      stored.push(shown(doc.elements))
      return inner.save(id, doc, base)
    },
  }
  return { workspace, stored, net }
}

const shown = (elements: readonly DrawingElement[]): string[] =>
  elements.filter((element) => !element.isDeleted).map((element) => element.id)

/** Whether closing the page now asks the user first. */
const warns = (): boolean => {
  const event = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(event)
  return event.defaultPrevented
}

async function hidePage(): Promise<void> {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
  await settle()
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
}

describe('a drawing closed before it is saved', () => {
  /** ID open with one stored element, beside another drawing to switch to. */
  async function opened() {
    const { inner, rev } = await seeded(docOf(el('old')))
    await inner.save(OTHER, docOf(el('other')), null)
    const t = flaky(inner)
    const states: string[] = []
    const onStatus = (state: SaveState): void => void states.push(state.kind)
    const page = (id: string) => (
      <DrawProvider workspace={t.workspace} storage={storage}>
        <DrawDocument key={id} id={id} onStatus={onStatus} />
      </DrawProvider>
    )
    const view = render(page(ID))
    /** Waits for the editor of the drawing on the page; it has not loaded its data yet. */
    const mounted = async (): Promise<void> => {
      await waitFor(() => expect(view.queryByTestId('editor')).not.toBeNull())
      await settle()
    }
    const ready = async (): Promise<void> => {
      await mounted()
      await act(async () => editor.initialize())
      await settle()
    }
    const go = async (id: string): Promise<void> => {
      view.rerender(page(id))
      await mounted()
    }
    await ready()
    const edit = (...elements: DrawingElement[]) =>
      act(async () => editor.current.edit([el('old'), ...elements]))
    /** Closes the drawing while the connection is gone. */
    const leaveOffline = async (): Promise<void> => {
      t.net.up = false
      view.rerender(page(OTHER))
      await settle()
    }
    /** Another writer was first: the save of `new` finds it. */
    const conflict = async (): Promise<void> => {
      await inner.save(ID, docOf(el('old'), el('theirs')), rev)
      await edit(el('new'))
      await hidePage()
      expect(states.at(-1)).toBe('conflict')
      t.stored.length = 0
    }
    return { ...t, inner, view, page, states, ready, go, edit, leaveOffline, conflict }
  }

  test('keeps its name from a new drawing after it was trashed', async () => {
    const NAME = 'Untitled.excalidraw'
    const { inner } = await seeded()
    await inner.save(NAME, docOf(el('old')), null)
    let actions: DrawActions | undefined
    function Probe(): null {
      actions = useDrawActions()
      return null
    }
    const page = (id: string) => (
      <DrawProvider workspace={inner} storage={storage}>
        <Probe />
        <DrawDocument key={id} id={id} />
      </DrawProvider>
    )
    const view = render(page(NAME))
    await waitFor(() => expect(view.queryByTestId('editor')).not.toBeNull())
    await act(async () => editor.initialize())
    await settle()

    await act(async () => actions!.trash([NAME]))
    await act(async () => editor.current.edit([el('old'), el('stroke')]))
    view.rerender(page(ID))
    await settle()
    const made = await act(() => actions!.create({ folder: '' }))

    expect(made).toBe('Untitled 2.excalidraw')
    expect((await inner.read(made!)).doc.elements).toEqual([])
    expect(documentsOf(inner).has(NAME)).toBe(true)
    dropDocument(documentsOf(inner), NAME) // its page-close warning would outlive the test
  })

  test.each([
    {
      how: 'a rename',
      held: 'Untitled.excalidraw',
      other: 'Other.excalidraw',
      act: (actions: DrawActions) => actions.rename('Other.excalidraw', 'Untitled'),
    },
    {
      how: 'a move of its folder',
      held: 'dst/x/Untitled.excalidraw',
      other: 'x/Untitled.excalidraw',
      act: (actions: DrawActions) => actions.move(['x'], 'dst'),
    },
  ])('keeps its name from $how after it was trashed', async ({ held, other, act: change }) => {
    const { inner } = await seeded()
    await inner.save(held, docOf(el('old')), null)
    await inner.save(other, docOf(el('other')), null)
    let actions: DrawActions | undefined
    function Probe(): null {
      actions = useDrawActions()
      return null
    }
    const page = (id: string) => (
      <DrawProvider workspace={inner} storage={storage}>
        <Probe />
        <DrawDocument key={id} id={id} />
      </DrawProvider>
    )
    const view = render(page(held))
    await waitFor(() => expect(view.queryByTestId('editor')).not.toBeNull())
    await act(async () => editor.initialize())
    await settle()

    await act(async () => actions!.trash([held]))
    await act(async () => editor.current.edit([el('old'), el('stroke')]))
    view.rerender(page(ID))
    await settle()
    const entry = documentsOf(inner).get(held)
    const before = await inner.read(other)
    await act(() => change(actions!))

    expect(await inner.read(other)).toEqual(before)
    expect((await inner.list()).drawings.map((drawing) => drawing.id)).not.toContain(held)
    expect(entry).toBeDefined()
    expect(documentsOf(inner).get(held)).toBe(entry!)
    dropDocument(documentsOf(inner), held) // its page-close warning would outlive the test
  })

  test('inside the delay stores the edit, and never an empty drawing', async () => {
    const t = await opened()
    await t.edit(el('new'))
    await t.go(OTHER)
    expect(t.stored).toEqual([['old', 'new']])
    expect(warns()).toBe(false)
  })

  test('opens again with its scene and its warning while saves and reads fail', async () => {
    const t = await opened()
    await t.edit(el('new'))
    await t.leaveOffline()
    expect(warns()).toBe(true)
    await t.go(ID)
    await t.ready()
    expect(shown(editor.current.elements())).toEqual(['old', 'new'])
    expect(t.states.at(-1)).toBe('error')
    expect(warns()).toBe(true)

    t.net.up = true
    await t.edit(el('new'), el('more'))
    await t.go(OTHER)
    expect(shown((await t.inner.read(ID)).doc.elements)).toEqual(['old', 'new', 'more'])
    expect(warns()).toBe(false)
  })

  test('opens again with its scene and its warning after its provider was unmounted', async () => {
    const t = await opened()
    await t.edit(el('new'))
    t.net.up = false
    t.view.unmount()
    await settle()
    expect(warns()).toBe(true)
    const back = render(t.page(ID))
    await waitFor(() => expect(back.queryByTestId('editor')).not.toBeNull())
    await act(async () => editor.initialize())
    await settle()
    expect(shown(editor.current.elements())).toEqual(['old', 'new'])
    expect(t.states.at(-1)).toBe('error')

    t.net.up = true
    back.unmount()
    await settle()
    expect(t.stored).toEqual([['old', 'new']])
    expect(warns()).toBe(false)
  })

  test('writes the held scene when the page hides before the editor has loaded it', async () => {
    const t = await opened()
    await t.edit(el('new'))
    await t.leaveOffline()
    await t.go(ID)
    t.net.up = true
    expect(editor.current.elements()).toEqual([])
    await hidePage()
    expect(t.stored).toEqual([['old', 'new']])
  })

  test('shows its unanswered conflict again, and the answer is stored', async () => {
    const t = await opened()
    await t.conflict()
    await t.go(OTHER)
    expect(warns()).toBe(true)
    await t.go(ID)
    await t.ready()
    expect(shown(editor.current.elements())).toEqual(['old', 'new'])
    const page = within(document.body)
    expect(page.queryByText(DIALOG)).not.toBeNull()

    await act(async () => fireEvent.click(page.getByRole('button', { name: 'Merge' })))
    await settle()
    expect(shown((await t.inner.read(ID)).doc.elements).toSorted()).toEqual([
      'new',
      'old',
      'theirs',
    ])
    expect(warns()).toBe(false)
  })

  test('with an unanswered conflict writes nothing when the page hides, loaded or not', async () => {
    const t = await opened()
    await t.conflict()
    await t.go(OTHER)
    await t.go(ID)
    await hidePage()
    await act(async () => editor.initialize())
    await hidePage()
    expect(t.stored).toEqual([])
    expect(t.states.at(-1)).toBe('conflict')
  })
})
