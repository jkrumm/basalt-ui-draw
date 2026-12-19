import '../setup/dom'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { DrawProvider, DrawTree } from '../../src/react/index.js'
import { seed, spied, storage } from './support.js'
import type { Spied } from './support.js'

let ws: Spied

const ui = () => within(document.body)
const row = (name: string): HTMLElement => ui().getByRole('treeitem', { name })

async function mount(ids: readonly string[]): Promise<void> {
  await seed(ws.workspace, ids)
  ws.calls.length = 0
  render(
    <DrawProvider workspace={ws.workspace} storage={storage}>
      <DrawTree />
    </DrawProvider>,
  )
  await ui().findByRole('treeitem', { name: 'a' })
}

/** Click a drawing's link as a person does: the row selects, takes the focus and becomes the active node. */
async function select(name: string): Promise<void> {
  await act(async () => {
    fireEvent.click(within(row(name)).getByText(name))
  })
}

async function press(name: string, key: string): Promise<void> {
  await act(async () => {
    // A browser sends both; the tree's hotkeys read `code`.
    fireEvent.keyDown(row(name), { key, code: key })
    fireEvent.keyUp(row(name), { key, code: key })
  })
}

/**
 * Type into an input. happy-dom reports no \`oninput\`, so React falls back to its polyfill, which notices a
 * changed value on the next key event: the keyup stands for the one after each keystroke.
 */
async function type(input: HTMLElement, value: string): Promise<void> {
  await act(async () => {
    fireEvent.change(input, { target: { value } })
    fireEvent.keyUp(input, { key: 'x', code: 'KeyX' })
  })
}

beforeEach(() => {
  storage.clear()
  ws = spied()
})

// dom.ts wires cleanup only for the file that imports it first; each file owns its own.
afterEach(() => {
  cleanup()
})

describe('the drawing tree', () => {
  test('Delete moves a node to the trash and deletes nothing', async () => {
    await mount(['a.excalidraw', 'b.excalidraw', 'x/c.excalidraw'])

    await select('a')
    await press('a', 'Delete')

    await waitFor(async () => {
      const live = await ws.workspace.list()
      expect(live.drawings.map((entry) => entry.id)).toEqual(['b.excalidraw', 'x/c.excalidraw'])
    })
    const trashed = await ws.workspace.list({ trash: true })
    expect(trashed.drawings.map((entry) => entry.id)).toEqual(['a.excalidraw'])
    expect(ws.calls).toContain('trash(a.excalidraw)')
    expect(ws.calls.filter((call) => /delete|remove|purge|destroy/i.test(call))).toEqual([])
    await waitFor(() => expect(ui().queryByRole('treeitem', { name: 'a' })).toBeNull())
  })

  test('F2 then a name moves the drawing to that name', async () => {
    await mount(['a.excalidraw', 'b.excalidraw'])

    await select('a')
    await press('a', 'F2')
    const input = ui().getByRole('textbox')
    await type(input, 'plan')
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' })
    })

    await waitFor(() => expect(ws.calls).toContain('move(a.excalidraw, plan.excalidraw)'))
    await waitFor(() => ui().getByRole('treeitem', { name: 'plan' }))
    expect((await ws.workspace.list()).drawings.map((entry) => entry.id)).toEqual([
      'b.excalidraw',
      'plan.excalidraw',
    ])
  })

  test('dragging a drawing onto a folder moves it into the folder', async () => {
    await mount(['a.excalidraw', 'x/c.excalidraw'])
    const dataTransfer = {
      setData() {},
      getData: () => '',
      setDragImage() {},
      effectAllowed: 'all',
      dropEffect: 'move',
      types: [] as string[],
    }

    await act(async () => {
      fireEvent.dragStart(row('a'), { dataTransfer })
    })
    await act(async () => {
      fireEvent.dragEnter(row('x'), { dataTransfer })
      fireEvent.dragOver(row('x'), { dataTransfer })
    })
    await act(async () => {
      fireEvent.drop(row('x'), { dataTransfer })
    })

    await waitFor(() => expect(ws.calls).toContain('move(a.excalidraw, x/a.excalidraw)'))
  })
})
