import '../setup/dom'
import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test'
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { treePrefs } from 'basalt-ui/ui/tree'
import { createMemoryWorkspace } from '../../src/core/index.js'
import { WAIT_MS } from '../setup/budget'
import {
  DrawHome,
  DrawProvider,
  createDrawActions,
  recordOpened,
  useDraw,
} from '../../src/react/index.js'
import type { DrawContextValue, DrawHomeView, PreviewStore } from '../../src/react/index.js'
import { seed, spied, storage } from './support.js'
import type { Spied } from './support.js'

const START = Date.UTC(2026, 11, 1, 12, 0, 0)
const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAAAAACw='

let ws: Spied
let opened: string[]
let draw: DrawContextValue

const ui = () => within(document.body)

function Probe(): null {
  draw = useDraw()
  return null
}

const mount = (previews?: PreviewStore, view?: DrawHomeView) =>
  render(
    <DrawProvider workspace={ws.workspace} storage={storage} previews={previews}>
      <Probe />
      <DrawHome onOpen={(id) => void opened.push(id)} view={view} />
    </DrawProvider>,
  )

/** The card links in the order the page shows them, of the section named. */
const names = (section = 'All drawings'): string[] =>
  within(ui().getByRole('region', { name: section }))
    .getAllByRole('link')
    .map((link) => link.getAttribute('aria-label') ?? link.textContent ?? '')

/** Seeds one drawing per id, each a second later than the one before. */
async function seedInOrder(ids: readonly string[]): Promise<void> {
  for (const [index, id] of ids.entries()) {
    setSystemTime(new Date(START + index * 1000))
    await seed(ws.workspace, [id])
  }
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    fireEvent.click(element)
  })
}

beforeEach(() => {
  storage.clear()
  setSystemTime(new Date(START))
  opened = []
  ws = spied(createMemoryWorkspace())
})

afterEach(() => {
  cleanup()
  setSystemTime()
})

describe('DrawHome', () => {
  test('200 drawings make 200 cards, each image lazy and of a set size', async () => {
    await seed(
      ws.workspace,
      Array.from({ length: 200 }, (_, n) => `d${n}.excalidraw`),
    )

    mount({ get: async () => PIXEL, put: async () => {} })

    await waitFor(() => expect(document.querySelectorAll('img')).toHaveLength(200), {
      timeout: 10_000 + WAIT_MS,
    })
    expect(names()).toHaveLength(200)
    for (const img of document.querySelectorAll('img')) {
      expect(img.getAttribute('loading')).toBe('lazy')
      expect(img.getAttribute('width')).toBe('640')
      expect(img.getAttribute('height')).toBe('480')
    }
  }, 60_000)

  test('a drawing with no preview says so, and links to its page', async () => {
    await seed(ws.workspace, ['plans/roadmap.excalidraw'])

    mount()

    const link = await ui().findByRole('link', { name: 'roadmap' })
    expect(link.getAttribute('href')).toBe('/d/plans%2Froadmap.excalidraw')
    expect(ui().getByText('No preview yet')).toBeTruthy()
  })

  test('shows the newest first, sorts by name and remembers it', async () => {
    await seedInOrder(['b.excalidraw', 'a.excalidraw', 'c.excalidraw'])
    mount()
    await ui().findByRole('link', { name: 'a' })
    expect(names()).toEqual(['c', 'a', 'b'])

    await click(ui().getByRole('button', { name: 'Name' }))

    expect(names()).toEqual(['a', 'b', 'c'])
    cleanup()
    mount()
    await ui().findByRole('link', { name: 'a' })
    expect(names()).toEqual(['a', 'b', 'c'])
  })

  test("the star writes the tree's favourites and the card joins the favourites section", async () => {
    await seed(ws.workspace, ['a.excalidraw', 'b.excalidraw'])
    mount()
    await ui().findByRole('link', { name: 'a' })
    expect(ui().queryByRole('region', { name: 'Favorites' })).toBeNull()

    await click(ui().getByRole('button', { name: 'Add a to favorites' }))

    expect(treePrefs('draw', { storage }).get().favorites).toEqual(['a.excalidraw'])
    expect(names('Favorites')).toEqual(['a'])

    await click(ui().getAllByRole('button', { name: 'Remove a from favorites' })[0] as HTMLElement)

    expect(treePrefs('draw', { storage }).get().favorites).toEqual([])
  })

  test('lists what was opened, newest first, and follows a rename', async () => {
    await seed(ws.workspace, ['a.excalidraw', 'b.excalidraw'])
    mount()
    await ui().findByRole('link', { name: 'a' })
    expect(ui().queryByRole('region', { name: 'Recently opened' })).toBeNull()

    await act(async () => {
      recordOpened('a.excalidraw')
      recordOpened('b.excalidraw')
    })

    const recent = () =>
      within(ui().getByRole('navigation', { name: 'Recently opened' }))
        .getAllByRole('link')
        .map((link) => link.querySelector('span')?.textContent)
    expect(recent()).toEqual(['b', 'a'])

    await act(async () => {
      await createDrawActions(draw).rename('a.excalidraw', 'z')
    })

    await waitFor(() => expect(recent()).toEqual(['b', 'z']))
  })

  test('the filter narrows by name only', async () => {
    await seed(ws.workspace, ['plans/roadmap.excalidraw', 'sketch.excalidraw'])
    mount()
    await ui().findByRole('link', { name: 'sketch' })
    const filter = ui().getByRole('searchbox', { name: 'Filter by name' })
    const type = async (value: string): Promise<void> => {
      // React's change polyfill (happy-dom has no oninput) watches an input only once it has the focus
      await act(async () => filter.focus())
      await act(async () => {
        fireEvent.change(filter, { target: { value } })
        fireEvent.keyUp(filter, { key: 'x', code: 'KeyX' })
      })
    }

    await type('ROAD')
    expect(names()).toEqual(['roadmap'])

    await type('plans')
    expect(ui().getByText(/No drawing's name has plans/)).toBeTruthy()
  })

  test('the list view is a table of name, folder and age whose row opens the drawing', async () => {
    await seed(ws.workspace, ['plans/roadmap.excalidraw'])
    mount()
    await ui().findByRole('link', { name: 'roadmap' })

    await click(ui().getByRole('button', { name: 'List' }))

    const table = ui().getByRole('table', { name: 'All drawings' })
    for (const header of ['Name', 'Folder', 'Modified']) {
      expect(within(table).getByRole('columnheader', { name: new RegExp(header) })).toBeTruthy()
    }
    await click(within(table).getByText('plans'))
    expect(opened).toEqual(['plans/roadmap.excalidraw'])
  })

  test('the menu renames a drawing and moves it to the trash', async () => {
    await seed(ws.workspace, ['a.excalidraw'])
    mount()
    await ui().findByRole('link', { name: 'a' })

    await click(ui().getByRole('button', { name: 'Actions for a' }))
    await click(await ui().findByRole('menuitem', { name: 'Rename' }))
    const input = (await ui().findByRole('textbox', { name: 'Name' })) as HTMLInputElement
    input.value = 'b'
    await act(async () => {
      fireEvent.submit(input.closest('form') as HTMLFormElement)
    })
    await ui().findByRole('link', { name: 'b' })

    await click(ui().getByRole('button', { name: 'Actions for b' }))
    await click(await ui().findByRole('menuitem', { name: 'Move to trash' }))

    await ui().findByText('No drawings yet')
    const trashed = await ws.workspace.list({ trash: true })
    expect(trashed.drawings.map((entry) => entry.id)).toEqual(['b.excalidraw'])
  })

  test('the favorites view lists the starred drawings alone', async () => {
    await seed(ws.workspace, ['a.excalidraw', 'b.excalidraw'])
    treePrefs('draw', { storage }).set((old) => ({ ...old, favorites: ['b.excalidraw'] }))
    mount(undefined, 'favorites')

    await ui().findByRole('link', { name: 'b' })
    expect(names('Favorites')).toEqual(['b'])
    expect(ui().queryByRole('region', { name: 'All drawings' })).toBeNull()
    expect(ui().queryByRole('searchbox', { name: 'Filter by name' })).toBeNull()
  })

  test('the recent view lists the opened drawings alone, and says so when there are none', async () => {
    await seed(ws.workspace, ['a.excalidraw', 'b.excalidraw'])
    mount(undefined, 'recent')
    await ui().findByText('Nothing opened yet')

    await act(async () => {
      recordOpened('a.excalidraw')
    })

    const links = within(
      await ui().findByRole('navigation', { name: 'Recently opened' }),
    ).getAllByRole('link')
    expect(links).toHaveLength(1)
    expect(ui().queryByRole('region', { name: 'All drawings' })).toBeNull()
  })

  test('an empty workspace starts the first drawing', async () => {
    mount()
    await ui().findByText('No drawings yet')

    await click(ui().getByRole('button', { name: 'New drawing' }))

    await waitFor(() => expect(opened).toEqual(['Untitled.excalidraw']))
    const listing = await ws.workspace.list()
    expect(listing.drawings.map((entry) => entry.id)).toEqual(['Untitled.excalidraw'])
  })
})
