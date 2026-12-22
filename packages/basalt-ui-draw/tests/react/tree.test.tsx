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

describe('a notes vault', () => {
  const VAULT = ['inbox', 'journal', 'projects', 'archive', 'a']
  const DRAWINGS = ['a/b/c/one.excalidraw', 'a/b/c/two.excalidraw', 'a/b/c/three.excalidraw']

  async function mountVault(
    options: { onActiveChange?: (id: string) => void } = {},
  ): Promise<void> {
    for (const folder of VAULT) await ws.workspace.mkdir(folder)
    await seed(ws.workspace, DRAWINGS)
    render(
      <DrawProvider workspace={ws.workspace} storage={storage} folders="with-drawings">
        <DrawTree onActiveChange={options.onActiveChange} />
      </DrawProvider>,
    )
    await ui().findByRole('treeitem', { name: 'one' })
  }

  test('only the drawings show, under the folder they share, and a button names what is hidden', async () => {
    await mountVault()

    expect(
      ui()
        .getAllByRole('treeitem')
        .map((item) => item.textContent),
    ).toEqual(['one', 'three', 'two'])
    expect(ui().getByRole('tree', { name: 'b / c' })).toBeTruthy()
    // the header cuts a/b/c to two segments and describes itself with the whole path
    const described = ui().getByText('b / c').getAttribute('aria-describedby') ?? ''
    expect(document.getElementById(described)?.textContent).toBe('a/b/c')
    // five top folders, a/b and a/b/c
    ui().getByRole('button', { name: 'Show all folders (7 hidden)' })
  })

  test('the button shows the whole tree from the root and the same button goes back', async () => {
    await mountVault()

    await act(async () => {
      fireEvent.click(ui().getByRole('button', { name: 'Show all folders (7 hidden)' }))
    })
    await ui().findByRole('treeitem', { name: 'inbox' })
    expect(ui().getByRole('tree', { name: 'Drawings' })).toBeTruthy()

    await act(async () => {
      fireEvent.click(ui().getByRole('button', { name: 'Show only folders with drawings' }))
    })
    await waitFor(() => expect(ui().queryByRole('treeitem', { name: 'inbox' })).toBeNull())
    ui().getByRole('button', { name: 'Show all folders (7 hidden)' })
  })

  test('New file makes the drawing in the start folder and opens it', async () => {
    const active: string[] = []
    await mountVault({ onActiveChange: (id) => void active.push(id) })

    await act(async () => {
      fireEvent.click(ui().getByRole('button', { name: 'New file' }))
    })

    await waitFor(() => expect(active).toEqual(['a/b/c/Untitled.excalidraw']))
    expect((await ws.workspace.list()).drawings.map((entry) => entry.id)).toContain(
      'a/b/c/Untitled.excalidraw',
    )
  })

  test('without the mode the tree is whole and has no button', async () => {
    await seed(ws.workspace, DRAWINGS)
    render(
      <DrawProvider workspace={ws.workspace} storage={storage}>
        <DrawTree />
      </DrawProvider>,
    )
    await ui().findByRole('treeitem', { name: 'a' })

    expect(ui().queryByRole('button', { name: /folders/ })).toBeNull()
  })
})

describe('a folder the tree activates', () => {
  test('is no drawing to open: onActiveChange is not called with its id', async () => {
    const active: string[] = []
    await seed(ws.workspace, ['a/b/one.excalidraw'])
    render(
      <DrawProvider workspace={ws.workspace} storage={storage}>
        <DrawTree onActiveChange={(id) => void active.push(id)} />
      </DrawProvider>,
    )
    await ui().findByRole('treeitem', { name: 'a' })

    await select('a')

    expect(active).toEqual([])
  })
})

describe('a new drawing', () => {
  test('is opened: New file calls onActiveChange with its id', async () => {
    const active: string[] = []
    await seed(ws.workspace, ['a.excalidraw'])
    render(
      <DrawProvider workspace={ws.workspace} storage={storage}>
        <DrawTree onActiveChange={(id) => void active.push(id)} />
      </DrawProvider>,
    )
    await ui().findByRole('treeitem', { name: 'a' })

    await act(async () => {
      fireEvent.click(ui().getByRole('button', { name: 'New file' }))
    })

    await waitFor(() => expect(active).toEqual(['Untitled.excalidraw']))
  })
})
