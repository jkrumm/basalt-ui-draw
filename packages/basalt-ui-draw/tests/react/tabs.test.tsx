import '../setup/dom'
import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import type { Command } from 'basalt-ui/shell'
import { useState } from 'react'
import type { ReactElement } from 'react'
import { createMemoryWorkspace } from '../../src/core/index.js'
import type { DrawingId } from '../../src/core/index.js'
import { createDrawActions } from '../../src/react/actions.js'
import { DrawProvider, useDraw } from '../../src/react/DrawProvider.js'
import type { DrawContextValue } from '../../src/react/DrawProvider.js'
import { DrawTabs, drawTabCommands, openDrawTab } from '../../src/react/DrawTabs.js'
import { MAX_CLOSED, closeTab, tabsStore } from '../../src/react/tabs/tab-state.js'
import { docOf, el, fakeEditor, fakeEngine } from './save-support.js'
import { seed, spied, storage } from './support.js'
import type { Spied } from './support.js'

// happy-dom has no popover API, which the tab's context menu calls
Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} })

const editor = fakeEditor()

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

const A = 'a.excalidraw'
const B = 'b.excalidraw'
const C = 'plans/c.excalidraw'

let ws: Spied
let draw: DrawContextValue
/** Where the host was asked to go. */
let visited: (DrawingId | null)[]
let go: (id: DrawingId | undefined) => void

const ui = () => within(document.body)

function Probe(): null {
  draw = useDraw()
  return null
}

/** A host as an app is one: the route is its state, and only it navigates. */
function Route(props: { start: DrawingId | undefined; editing: boolean }): ReactElement {
  const [id, setId] = useState(props.start)
  go = setId
  return (
    <>
      <DrawTabs
        activeId={id}
        onActiveChange={(next) => {
          visited.push(next)
          setId(next ?? undefined)
        }}
      />
      {props.editing && id !== undefined && <DrawDocument key={id} id={id} />}
    </>
  )
}

const mount = (start?: DrawingId, editing = false) =>
  render(
    <DrawProvider workspace={ws.workspace} storage={storage}>
      <Probe />
      <Route start={start} editing={editing} />
    </DrawProvider>,
  )

const names = (): string[] =>
  ui()
    .queryAllByRole('tab')
    // a removed tab reads "name, Removed" to a screen reader
    .map((tab) => (tab.textContent ?? '').replace(/, Removed$/, ''))

const tab = (name: string): HTMLElement =>
  ui().getByRole('tab', { name: new RegExp(`^${name}( ?, Removed)?$`) })

/** The notice under the strip for the shown drawing; the tab's own menu also holds a Restore. */
const notice = () => within(ui().getByRole('alert'))

const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 3)))
}

/** Opens each id in its own tab, the last one shown. */
async function openAll(...ids: DrawingId[]): Promise<void> {
  for (const id of ids) await act(async () => go(id))
  await settle()
}

async function press(element: HTMLElement, key: string, options: object = {}): Promise<void> {
  await act(async () => void fireEvent.keyDown(element, { key, ...options }))
  await settle()
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => void fireEvent.click(element))
  await settle()
}

async function pin(name: string): Promise<void> {
  await act(async () => void fireEvent.contextMenu(tab(name)))
  const box = tab(name).closest<HTMLElement>('[data-id]') ?? document.body
  await click(within(box).getByRole('button', { name: 'Pin', hidden: true }))
}

beforeEach(async () => {
  storage.clear()
  tabsStore(storage).reset()
  visited = []
  ws = spied(createMemoryWorkspace())
  await seed(ws.workspace, [A, B, C])
})

afterEach(cleanup)

describe('DrawTabs', () => {
  test('a shown drawing gets a tab named after it, and selecting one asks the host', async () => {
    mount()
    await openAll(A, B, C, A)

    expect(names()).toEqual(['a', 'b', 'c'])
    expect(tab('a').getAttribute('aria-selected')).toBe('true')

    await click(tab('b'))

    expect(visited).toEqual([B])
  })

  test('pin moves a tab left of the unpinned ones, and it does not close', async () => {
    mount()
    await openAll(A, B, C)

    await pin('c')

    expect(names()).toEqual(['c', 'a', 'b'])
    await press(tab('c'), 'Delete')
    await act(
      async () =>
        void fireEvent(tab('c'), new MouseEvent('auxclick', { button: 1, bubbles: true })),
    )
    await settle()
    expect(names()).toEqual(['c', 'a', 'b'])
  })

  test('a reorder persists, and a new provider on the same storage restores the order', async () => {
    const view = mount()
    await openAll(A, B, C)

    await press(tab('c'), 'ArrowLeft', { altKey: true })

    expect(names()).toEqual(['a', 'c', 'b'])
    expect(JSON.parse(storage.getItem('basalt:draw:tabs') ?? '{}').value.open).toEqual([A, C, B])

    view.unmount()
    mount()
    await settle()

    expect(names()).toEqual(['a', 'c', 'b'])
  })

  test('closing the shown tab goes to its right neighbour, else the left', async () => {
    mount()
    await openAll(A, B, C, B)

    await press(tab('b'), 'Delete')
    expect(visited).toEqual([C])

    await press(tab('c'), 'Delete')
    expect(visited).toEqual([C, A])

    await press(tab('a'), 'Delete')
    expect(visited).toEqual([C, A, null])
    expect(names()).toEqual([])
  })

  test('close then reopen restores the tab', async () => {
    const opened: DrawingId[] = []
    mount()
    await openAll(A, B)
    const commands = drawTabCommands({ storage, onActiveChange: (id) => void opened.push(id) })
    // what a host spreads into `defineCommands`
    void (commands satisfies Record<string, Command>)
    const reopen = commands['draw.reopen-tab']
    expect(reopen.enabled()).toBe(false)

    await press(tab('a'), 'Delete')
    expect(names()).toEqual(['b'])
    expect(reopen.enabled()).toBe(true)
    await act(async () => reopen.run())

    expect(names()).toEqual(['b', 'a'])
    expect(opened).toEqual([A])
  })

  test('a moved drawing keeps its tab under the new id, and the host follows the shown one', async () => {
    mount()
    await openAll(C, A, B)
    await pin('c')

    await act(async () => createDrawActions(draw).rename(B, 'renamed'))
    await act(async () => createDrawActions(draw).move(['plans'], 'archive'))
    await settle()

    expect(names()).toEqual(['c', 'a', 'renamed'])
    expect(visited).toEqual(['renamed.excalidraw'])
    expect(tabsStore().get().open).toEqual(['archive/plans/c.excalidraw', A, 'renamed.excalidraw'])
    expect(tabsStore().get().pinned).toEqual(['archive/plans/c.excalidraw'])
  })

  test("Reopen closed tab in the strip's list menu brings the last closed tab back, and is off with none", async () => {
    mount()
    await openAll(A, B)
    const more = () => ui().getByRole('button', { name: 'More' })

    await click(more())
    const off = await ui().findByRole('menuitem', { name: 'Reopen closed tab' })
    expect(off.hasAttribute('data-disabled')).toBe(true)
    await press(off, 'Escape')

    await press(tab('a'), 'Delete')
    expect(names()).toEqual(['b'])
    await click(more())
    await click(await ui().findByRole('menuitem', { name: 'Reopen closed tab' }))

    expect(names()).toEqual(['b', 'a'])
    expect(visited).toEqual([A])
  })

  test('with every tab closed the strip stays, and its list menu reopens the last one', async () => {
    mount()
    await openAll(A)
    await press(tab('a'), 'Delete')
    expect(names()).toEqual([])

    await click(ui().getByRole('button', { name: 'More' }))
    await click(await ui().findByRole('menuitem', { name: 'Reopen closed tab' }))

    expect(names()).toEqual(['a'])
    expect(visited).toEqual([null, A])
  })

  test('a trashed drawing keeps a struck tab, and Restore on its menu or the notice brings it back', async () => {
    mount()
    await openAll(A, B)

    await act(async () => createDrawActions(draw).trash([B]))
    await settle()

    expect(names()).toEqual(['a', 'b'])
    expect(tab('b').getAttribute('data-removed')).toBe('')
    expect(tab('b').querySelector('.line-through')?.textContent).toBe('b')
    expect(tab('a').hasAttribute('data-removed')).toBe(false)
    await act(async () => void fireEvent.contextMenu(tab('b')))
    const box = tab('b').closest<HTMLElement>('[data-id]') ?? document.body
    await click(within(box).getByRole('button', { name: 'Restore', hidden: true }))
    expect(ws.calls).toContain(`restore(${B})`)
  })

  test('a trashed drawing keeps its tab with Restore, which brings it back', async () => {
    mount()
    await openAll(A, B)

    await act(async () => createDrawActions(draw).trash([B]))
    await settle()

    expect(names()).toHaveLength(2)
    await click(await waitFor(() => notice().getByRole('button', { name: 'Restore' })))

    await waitFor(() => expect(ui().queryByRole('button', { name: 'Restore' })).toBeNull())
    expect(ws.calls).toContain(`restore(${B})`)
  })

  test('a drawing that did not open from the trash opens after Restore', async () => {
    await ws.workspace.trash(B)
    mount(B, true)

    await click(await waitFor(() => notice().getByRole('button', { name: 'Restore' })))

    await waitFor(() => expect(ui().queryByTestId('editor')).not.toBeNull())
  })

  test('a stored tab of a drawing that is nowhere can only be closed, and is not offered again', async () => {
    openDrawTab(A)
    openDrawTab('gone.excalidraw')

    mount('gone.excalidraw')

    const button = await waitFor(() => ui().getByRole('button', { name: 'Close tab' }))
    expect(ui().queryByRole('button', { name: 'Restore' })).toBeNull()
    await click(button)

    expect(names()).toEqual(['a'])
    expect(visited).toEqual([A])
    expect(tabsStore().get().closed).toEqual([])
  })

  test('closing an unsaved tab saves it before the tab leaves', async () => {
    mount(undefined, true)
    await openAll(B, A)
    await waitFor(() => expect(ui().queryByTestId('editor')).not.toBeNull())
    await settle()
    const tabsAtSave: string[][] = []
    const save = ws.workspace.save.bind(ws.workspace)
    ws.workspace.save = async (...args) => {
      tabsAtSave.push(names())
      return save(...args)
    }
    await act(async () => editor.current.edit(docOf(el('stroke')).elements ?? []))
    expect(tabsAtSave).toEqual([])

    await press(tab('a'), 'Delete')

    expect(tabsAtSave).toEqual([['b', 'a']])
    expect(names()).toEqual(['b'])
    expect((await ws.workspace.read(A)).doc.elements).toHaveLength(1)
  })

  test('a save that failed as the reader switched away is retried before its tab closes', async () => {
    mount(undefined, true)
    await openAll(B, A)
    await waitFor(() => expect(ui().queryByTestId('editor')).not.toBeNull())
    await settle()
    const save = ws.workspace.save.bind(ws.workspace)
    ws.workspace.save = async () => {
      throw new Error('disk full')
    }
    await act(async () => editor.current.edit(docOf(el('stroke')).elements ?? []))
    await openAll(B)

    await press(tab('a'), 'Delete')
    expect(names()).toEqual(['b', 'a'])

    ws.workspace.save = save
    await press(tab('a'), 'Delete')
    expect(names()).toEqual(['b'])
    expect((await ws.workspace.read(A)).doc.elements).toHaveLength(1)
  })

  test('a tab whose drawing cannot be saved stays', async () => {
    mount(A)
    await settle()
    draw.session.documents.set(A, {
      flush: async () => {},
      getState: () => ({ kind: 'error', message: 'disk full' }),
    })

    await press(tab('a'), 'Delete')

    expect(names()).toEqual(['a'])
    expect(visited).toEqual([])
  })

  test('a trashed drawing with an unsaved change keeps its tab until it is restored', async () => {
    mount(A, true)
    await waitFor(() => expect(ui().queryByTestId('editor')).not.toBeNull())
    await settle()
    await act(async () => createDrawActions(draw).trash([A]))
    await settle()
    await act(async () => editor.current.edit(docOf(el('late')).elements ?? []))

    await click(ui().getByRole('button', { name: 'Close tab' }))
    expect(names()).toEqual(['a'])

    await click(notice().getByRole('button', { name: 'Restore' }))
    await click(ui().getByRole('button', { name: 'Close' }))
    expect(names()).toEqual([])
    expect((await ws.workspace.read(A)).doc.elements).toHaveLength(1)
  })

  test('a drawing gone for good closes although its editor cannot save', async () => {
    mount('gone.excalidraw')
    const button = await waitFor(() => ui().getByRole('button', { name: 'Close tab' }))
    draw.session.documents.set('gone.excalidraw', {
      flush: async () => {},
      getState: () => ({ kind: 'error', message: 'no drawing' }),
    })

    await click(button)

    expect(names()).toEqual([])
  })

  /** `A` open in an editor, with a change that waits for its save. */
  async function edited(): Promise<void> {
    mount(A, true)
    await waitFor(() => expect(ui().queryByTestId('editor')).not.toBeNull())
    await settle()
    await act(async () => editor.current.edit(docOf(el('stroke')).elements ?? []))
  }

  const elementsAt = async (id: DrawingId): Promise<string[]> =>
    (await ws.workspace.read(id)).doc.elements.map((element) => element.id)

  const warns = (): boolean => {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }

  test('a rename within the delay keeps the edit', async () => {
    await edited()

    await act(async () => createDrawActions(draw).rename(A, 'renamed'))
    await settle()

    expect(visited).toEqual(['renamed.excalidraw'])
    expect(await elementsAt('renamed.excalidraw')).toEqual(['stroke'])
    expect(warns()).toBe(false)
  })

  test('an edit made while a rename runs is stored under the new id, and shown there', async () => {
    await edited()
    const move = ws.workspace.move.bind(ws.workspace)
    ws.workspace.move = async (from, to) => {
      await move(from, to)
      await act(async () => editor.current.edit([el('stroke'), el('late')]))
    }

    await act(async () => createDrawActions(draw).rename(A, 'renamed'))
    await settle()

    expect(await elementsAt('renamed.excalidraw')).toEqual(['stroke', 'late'])
    expect(editor.current.elements().map((element) => element.id)).toEqual(['stroke', 'late'])
    expect([...draw.session.documents.keys()]).toEqual(['renamed.excalidraw'])
    expect(warns()).toBe(false)
  })

  test('a save that fails because the drawing moved under it goes to the new id', async () => {
    await edited()
    const { move, save } = ws.workspace
    let failed: (() => void) | undefined
    ws.workspace.move = async (from, to) => {
      await move(from, to)
      ws.workspace.save = async (...args) => {
        if (args[0] === A) await new Promise<void>((resolve) => (failed = resolve))
        return save(...args)
      }
      await act(async () => editor.current.edit([el('stroke'), el('late')]))
      void draw.session.documents.get(A)?.flush()
      await settle()
    }

    await act(async () => createDrawActions(draw).rename(A, 'renamed'))
    await settle()
    expect(failed).toBeDefined()
    await act(async () => failed?.())
    await settle()

    expect(await elementsAt('renamed.excalidraw')).toEqual(['stroke', 'late'])
    expect(warns()).toBe(false)
  })

  test('a trash within the delay keeps the edit', async () => {
    await edited()

    await act(async () => createDrawActions(draw).trash([A]))
    await settle()
    await ws.workspace.restore(A)

    expect(await elementsAt(A)).toEqual(['stroke'])
  })

  test('a drawing that cannot be saved is neither renamed nor trashed', async () => {
    await edited()
    const { save } = ws.workspace
    ws.workspace.save = async () => {
      throw new Error('disk full')
    }

    await act(async () => createDrawActions(draw).rename(A, 'renamed'))
    await act(async () => createDrawActions(draw).trash([A, B]))
    await settle()

    const left = (await ws.workspace.list()).drawings.map((entry) => entry.id)
    expect(left).toEqual([A, C])
    expect(warns()).toBe(true)
    ws.workspace.save = save
    await act(async () => draw.session.documents.get(A)?.flush())
    expect(await elementsAt(A)).toEqual(['stroke'])
  })

  test('closing the tab of a drawing gone for good forgets its changes, and the page warns no more', async () => {
    await edited()
    await act(async () => draw.session.documents.get(A)?.flush())
    // another program took it: neither in the workspace nor in the trash
    await ws.workspace.move(A, 'elsewhere.excalidraw')
    await act(async () => editor.current.edit([el('stroke'), el('late')]))
    await act(async () => draw.session.listStale.emit())
    await settle()
    expect(warns()).toBe(true)

    await click(await waitFor(() => ui().getByRole('button', { name: 'Close tab' })))

    expect(names()).toEqual([])
    expect(draw.session.documents.size).toBe(0)
    expect(warns()).toBe(false)
  })

  test(`at most ${MAX_CLOSED} closed tabs are kept, the last one first`, () => {
    let state = { open: [] as string[], pinned: [], active: null, closed: [] as string[] }
    state.open = Array.from({ length: MAX_CLOSED + 5 }, (_, n) => `d${n}.excalidraw`)
    for (const id of state.open) state = closeTab(state, id, true) as typeof state

    expect(state.closed).toHaveLength(MAX_CLOSED)
    expect(state.closed[0]).toBe(`d${MAX_CLOSED + 4}.excalidraw`)
  })
})
