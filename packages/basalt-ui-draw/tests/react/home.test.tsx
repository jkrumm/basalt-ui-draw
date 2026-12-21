import '../setup/dom'
import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test'
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { BP } from 'basalt-ui/tokens'
import { treePrefs } from 'basalt-ui/ui/tree'
import { createMemoryWorkspace } from '../../src/core/index.js'
import { PREVIEW_FORMAT } from '../../src/react/save/preview.js'
import { DARK_FILTER } from '../../src/react/theme/dark-filter.js'
import { WAIT_MS } from '../setup/budget'
import {
  DrawHome,
  DrawProvider,
  createDrawActions,
  recordOpened,
  useDraw,
  useDrawHomeControls,
} from '../../src/react/index.js'
import type {
  DetailsStore,
  DrawContextValue,
  DrawHomeControls,
  DrawHomeView,
  PreviewStore,
} from '../../src/react/index.js'
import { seed, spied, storage } from './support.js'
import type { Spied } from './support.js'

const START = Date.UTC(2026, 11, 1, 12, 0, 0)
const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAAAAACw='

let ws: Spied
let opened: string[]
let draw: DrawContextValue
let controls: DrawHomeControls

const ui = () => within(document.body)

function Probe(): null {
  draw = useDraw()
  return null
}

function ControlsProbe(): null {
  controls = useDrawHomeControls()
  return null
}

interface MountOptions {
  previews?: PreviewStore
  details?: DetailsStore
  view?: DrawHomeView
  toolbar?: 'inline' | 'none'
  folders?: 'all' | 'with-drawings'
}

const mount = (options: MountOptions = {}) =>
  render(
    <DrawProvider
      workspace={ws.workspace}
      storage={storage}
      previews={options.previews}
      details={options.details}
      folders={options.folders}
    >
      <Probe />
      <ControlsProbe />
      <DrawHome
        onOpen={(id) => void opened.push(id)}
        view={options.view}
        toolbar={options.toolbar}
      />
    </DrawProvider>,
  )

/** The card links in the order the page shows them, of the section named. */
const names = (section = 'All drawings'): string[] =>
  within(ui().getByRole('region', { name: section }))
    .getAllByRole('link')
    .map((link) => link.getAttribute('aria-label') ?? link.textContent ?? '')

/** The links of the table's rows, in order. */
const rows = (): string[] =>
  within(ui().getByRole('table', { name: 'All drawings' }))
    .getAllByRole('link')
    .map((link) => link.textContent ?? '')

/** Drawings to fill a workspace past the eight below which the page lists no recently opened. */
const MORE = Array.from({ length: 9 }, (_, n) => `more${n}.excalidraw`)

/** Seeds one drawing per id, each a second later than the one before. */
async function seedInOrder(ids: readonly string[], gap = 1000): Promise<void> {
  for (const [index, id] of ids.entries()) {
    setSystemTime(new Date(START + index * gap))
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

    mount({ previews: { get: async () => PIXEL, put: async () => {} } })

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

  describe('a preview on the page surface', () => {
    const only = async (format: 1 | 2): Promise<HTMLImageElement> => {
      await seed(ws.workspace, ['plans/roadmap.excalidraw'])
      mount({ previews: { get: async () => ({ url: PIXEL, format }), put: async () => {} } })
      return waitFor(() => {
        const img = document.querySelector('img')
        if (img === null) throw new Error('no image yet')
        return img
      })
    }
    const scheme = async (value: 'light' | 'dark'): Promise<void> => {
      await act(async () => document.documentElement.setAttribute('data-theme', value))
    }

    // unmounted first, so the attribute change reaches no mounted card outside act
    afterEach(() => {
      cleanup()
      document.documentElement.removeAttribute('data-theme')
    })

    test('in the dark scheme the image carries the editor filter, on the surface', async () => {
      await scheme('dark')
      const img = await only(PREVIEW_FORMAT)
      await waitFor(() => expect(img.style.getPropertyValue('--preview-filter')).toBe(DARK_FILTER))
      expect(img.className).toContain('filter-(--preview-filter)')
      expect(img.parentElement?.className).toContain('bg-surface')
    })

    test('in the light scheme the image carries none', async () => {
      await scheme('light')
      const img = await only(PREVIEW_FORMAT)
      expect(img.className).not.toContain('filter-')
      expect(img.parentElement?.className).toContain('bg-surface')
    })

    test('a preview of the first format is drawn as it is, on a white box, in both schemes', async () => {
      for (const value of ['dark', 'light'] as const) {
        cleanup()
        await scheme(value)
        const img = await only(1)
        expect(img.className).not.toContain('filter-')
        expect(img.parentElement?.className).toContain('bg-(--preview-page)')
        expect(img.parentElement?.className).not.toContain('bg-surface')
        expect(img.parentElement?.style.getPropertyValue('--preview-page')).toBe(BP.white)
      }
    })

    test('a store that returns a bare URL has the first format', async () => {
      await seed(ws.workspace, ['plans/roadmap.excalidraw'])
      await scheme('dark')
      mount({ previews: { get: async () => PIXEL, put: async () => {} } })
      const img = await waitFor(() => {
        const found = document.querySelector('img')
        if (found === null) throw new Error('no image yet')
        return found
      })
      expect(img.className).not.toContain('filter-')
    })
  })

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
    await seed(ws.workspace, ['a.excalidraw', 'b.excalidraw', ...MORE.slice(0, 7)])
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

  test("the list view is a table of the drawing's facts whose row opens the drawing", async () => {
    await seed(ws.workspace, ['plans/roadmap.excalidraw'])
    mount({ details: { get: async () => ({ elements: 3, summary: 'The plan' }) } })
    await ui().findByRole('link', { name: 'roadmap' })

    await click(ui().getByRole('button', { name: 'List' }))

    const table = ui().getByRole('table', { name: 'All drawings' })
    const headers = within(table)
      .getAllByRole('columnheader')
      .map((header) => header.textContent?.trim())
    // basalt-ui draws the entity column first; the preview follows it
    const order = [
      'Name',
      'Preview',
      'Summary',
      'Folder',
      'Elements',
      'Size',
      'Modified',
      'Opened',
      'Favorite',
    ]
    // the menu's column closes the row
    expect(headers).toEqual([...order, 'Actions'])
    expect(ui().queryByRole('button', { name: 'Sort by' })).toBeNull()
    await waitFor(() => expect(within(table).getByText('The plan')).toBeTruthy())
    await click(within(table).getByText('plans'))
    expect(opened).toEqual(['plans/roadmap.excalidraw'])
  })

  test('a click on a column header reorders the rows', async () => {
    // a day apart: the column compares as the relative time it draws
    await seedInOrder(['b.excalidraw', 'a.excalidraw', 'c.excalidraw'], 86_400_000)
    mount()
    await ui().findByRole('link', { name: 'a' })
    await click(ui().getByRole('button', { name: 'List' }))
    expect(rows()).toEqual(['c', 'a', 'b'])

    const sortBy = async (header: RegExp, direction: string): Promise<void> => {
      await click(within(ui().getByRole('columnheader', { name: header })).getByRole('button'))
      await click(await ui().findByRole('menuitemradio', { name: direction }))
    }

    await sortBy(/Modified/, 'Sort ascending')
    expect(rows()).toEqual(['b', 'a', 'c'])

    await sortBy(/Name/, 'Sort ascending')
    expect(rows()).toEqual(['a', 'b', 'c'])
  })

  test("the table's star and menu act on their row", async () => {
    await seed(ws.workspace, ['a.excalidraw'])
    mount()
    await ui().findByRole('link', { name: 'a' })
    await click(ui().getByRole('button', { name: 'List' }))

    await click(ui().getAllByRole('button', { name: 'Add a to favorites' })[0] as HTMLElement)
    expect(treePrefs('draw', { storage }).get().favorites).toEqual(['a.excalidraw'])
    expect(opened).toEqual([])

    await click(ui().getAllByRole('button', { name: /^Actions/ })[0] as HTMLElement)
    await click(await ui().findByRole('menuitem', { name: 'Move to trash' }))
    await ui().findByText('No drawings yet')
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
    mount({ view: 'favorites' })

    await ui().findByRole('link', { name: 'b' })
    expect(names('Favorites')).toEqual(['b'])
    expect(ui().queryByRole('region', { name: 'All drawings' })).toBeNull()
    expect(ui().queryByRole('searchbox', { name: 'Filter by name' })).toBeNull()
  })

  test('the recent view lists the opened drawings alone, and says so when there are none', async () => {
    await seed(ws.workspace, ['a.excalidraw', 'b.excalidraw'])
    mount({ view: 'recent' })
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

  test("an empty workspace under a host's own bar draws no New drawing of its own", async () => {
    mount({ toolbar: 'none' })
    await ui().findByText('No drawings yet')

    expect(ui().queryByRole('button', { name: 'New drawing' })).toBeNull()
  })

  test('New drawing on a vault lands beside the others under with-drawings, and at the top otherwise', async () => {
    for (const folder of ['inbox', 'journal', 'projects', 'archive', 'a']) {
      await ws.workspace.mkdir(folder)
    }
    await seed(ws.workspace, ['a/b/c/one.excalidraw', 'a/b/c/two.excalidraw'])
    mount({ folders: 'with-drawings' })
    await ui().findByText('one')

    await click(ui().getAllByRole('button', { name: 'New drawing' })[0] as HTMLElement)
    await waitFor(() => expect(opened).toEqual(['a/b/c/Untitled.excalidraw']))
    cleanup()

    mount()
    await ui().findByText('one')
    await click(ui().getAllByRole('button', { name: 'New drawing' })[0] as HTMLElement)
    await waitFor(() =>
      expect(opened).toEqual(['a/b/c/Untitled.excalidraw', 'Untitled.excalidraw']),
    )
  })

  test('useDrawHomeControls().create follows the provider too', async () => {
    await seed(ws.workspace, ['a/b/one.excalidraw'])
    mount({ folders: 'with-drawings', toolbar: 'none' })
    await ui().findByText('one')

    expect(await controls.create()).toBe('a/b/Untitled.excalidraw')
  })

  test('create resolves undefined, not a rejection, when the start folder cannot be read', async () => {
    await seed(ws.workspace, ['a/b/one.excalidraw'])
    mount({ folders: 'with-drawings', toolbar: 'none' })
    await ui().findByText('one')
    const failing = { ...ws.workspace, list: async () => Promise.reject(new Error('offline')) }
    const realList = ws.workspace.list.bind(ws.workspace)
    ws.workspace.list = failing.list as typeof ws.workspace.list

    try {
      expect(await controls.create()).toBeUndefined()
    } finally {
      ws.workspace.list = realList
    }
  })

  test('a details seam puts the count and the summary on the card, and no seam puts neither', async () => {
    await seed(ws.workspace, ['plans/q1/roadmap.excalidraw'])
    mount({ details: { get: async () => ({ elements: 47, summary: 'x' }) } })

    await ui().findByText(/47 elements/)
    const card = ui()
      .getByRole('link', { name: 'roadmap' })
      .closest('[data-slot=card]') as HTMLElement
    expect(within(card).getByText('x')).toBeTruthy()
    expect(card.textContent).toContain('plans / q1')
    cleanup()

    mount()
    await ui().findByRole('link', { name: 'roadmap' })
    expect(ui().queryByText(/elements/)).toBeNull()
    expect(document.querySelector('[data-slot=card] p')).toBeNull()
  })

  test('details are read once per id and rev, and a read that fails shows nothing', async () => {
    await seed(ws.workspace, ['a.excalidraw', 'b.excalidraw'])
    const asked: string[] = []
    mount({
      details: {
        get: async (id) => {
          asked.push(id)
          if (id === 'b.excalidraw') throw new Error('not there')
          return { elements: 1 }
        },
      },
    })

    await ui().findByText(/1 element/)
    await act(async () => controls.setView('list'))
    await act(async () => controls.setView('grid'))

    expect(ui().getAllByText(/element/)).toHaveLength(1)
    expect(asked.filter((id) => id === 'a.excalidraw')).toHaveLength(1)
  })

  test('the recently opened list is drawn above eight drawings and not at eight', async () => {
    await seed(ws.workspace, ['a.excalidraw', ...MORE.slice(0, 7)])
    mount()
    await ui().findByRole('link', { name: 'a' })
    await act(async () => {
      recordOpened('a.excalidraw')
    })
    expect(ui().queryByRole('navigation', { name: 'Recently opened' })).toBeNull()
    cleanup()

    await seed(ws.workspace, [MORE[7] as string])
    mount()
    await ui().findByRole('link', { name: 'a' })

    expect(ui().getByRole('navigation', { name: 'Recently opened' })).toBeTruthy()
  })

  test('a name of 40 characters is whole on a card, clamped to two lines and never truncated', async () => {
    const name = 'A-long-drawing-name-of-forty-characters!'
    expect(name).toHaveLength(40)
    await seed(ws.workspace, [`${name}.excalidraw`])
    mount()

    const text = await ui().findByText(name)
    expect(text.className).toContain('line-clamp-2')
    expect(text.className).not.toContain('truncate')
    expect(text.textContent).toBe(name)
  })

  test('toolbar none draws no filter, and the host narrows the list through the controls', async () => {
    await seed(ws.workspace, ['plans/roadmap.excalidraw', 'sketch.excalidraw'])
    mount({ toolbar: 'none' })
    await ui().findByRole('link', { name: 'sketch' })
    expect(ui().queryByRole('searchbox', { name: 'Filter by name' })).toBeNull()
    expect(ui().queryByRole('button', { name: 'New drawing' })).toBeNull()

    await act(async () => controls.setQuery('ROAD'))

    expect(names()).toEqual(['roadmap'])
    await act(async () => controls.setView('list'))
    expect(ui().getByRole('table', { name: 'All drawings' })).toBeTruthy()
    const id = await controls.create()
    expect(id).toBe('Untitled.excalidraw')
  })
})
