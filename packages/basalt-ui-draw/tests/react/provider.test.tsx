import '../setup/dom'
import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test'
import { ToastHost } from 'basalt-ui/page'
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  waitFor,
  within,
} from '@testing-library/react'
import { treePrefs } from 'basalt-ui/ui/tree'
import type { ReactNode } from 'react'
import {
  DrawProvider,
  LIST_INTERVAL_MS,
  subscribeDrawEvents,
  useDraw,
  useDrawActions,
  useDrawList,
} from '../../src/react/index.js'
import type { DrawEvent } from '../../src/react/index.js'
import { seed, spied, storage } from './support.js'
import type { Spied } from './support.js'

let ws: Spied
let events: DrawEvent[]
let unsubscribe: () => void

const wrapper = ({ children }: { children: ReactNode }) => (
  <DrawProvider workspace={ws.workspace} storage={storage}>
    {children}
  </DrawProvider>
)

const prefs = () => treePrefs('draw', { storage })

function favourites(ids: readonly string[]): void {
  storage.setItem(
    'basalt:tree:draw',
    JSON.stringify({
      v: 1,
      value: {
        favorites: ids,
        hidden: [],
        showHidden: false,
        icons: {},
        colors: {},
        sort: 'manual',
        expanded: null,
      },
    }),
  )
}

beforeEach(() => {
  storage.clear()
  ws = spied()
  events = []
  unsubscribe = subscribeDrawEvents((event) => events.push(event))
})

afterEach(() => {
  cleanup()
  unsubscribe()
  jest.useRealTimers()
})

describe('DrawProvider', () => {
  test('useDraw() outside the provider throws', () => {
    const quiet = console.error
    console.error = () => {}
    try {
      expect(() => renderHook(() => useDraw())).toThrow(/DrawProvider/)
    } finally {
      console.error = quiet
    }
  })

  test('the default link of a drawing is /d/<encoded id>', () => {
    const { result } = renderHook(() => useDraw(), { wrapper })

    expect(String(result.current.hrefFor('x/a b.excalidraw'))).toBe('/d/x%2Fa%20b.excalidraw')
  })

  test('a seam left out is nothing', () => {
    const { result } = renderHook(() => useDraw(), { wrapper })

    expect(result.current.previews).toBeUndefined()
  })
})

describe('moving a drawing', () => {
  test('rewrites the favourites and delivers one moved event', async () => {
    await seed(ws.workspace, ['a.excalidraw', 'x/b.excalidraw'])
    favourites(['a.excalidraw', 'b.excalidraw'])
    const { result } = renderHook(() => useDrawActions(), { wrapper })

    await act(async () => {
      await result.current.move(['a.excalidraw'], 'x')
    })

    expect(prefs().get().favorites).toEqual(['x/a.excalidraw', 'b.excalidraw'])
    expect(events).toEqual([{ type: 'moved', from: 'a.excalidraw', to: 'x/a.excalidraw' }])
    expect((await ws.workspace.list()).drawings.map((entry) => entry.id)).toEqual([
      'x/a.excalidraw',
      'x/b.excalidraw',
    ])
  })

  test('renaming a folder moves its drawings one by one and its open state follows', async () => {
    await seed(ws.workspace, ['old/a.excalidraw', 'old/deep/b.excalidraw', 'other.excalidraw'])
    storage.setItem(
      'basalt:tree:draw',
      JSON.stringify({
        v: 1,
        value: {
          favorites: ['old/deep/b.excalidraw'],
          hidden: [],
          showHidden: false,
          icons: {},
          colors: {},
          sort: 'manual',
          expanded: ['old', 'old/deep'],
        },
      }),
    )
    const { result } = renderHook(() => useDrawActions(), { wrapper })

    await act(async () => {
      await result.current.rename('old', 'new')
    })

    expect(events).toEqual([
      { type: 'moved', from: 'old/a.excalidraw', to: 'new/a.excalidraw' },
      { type: 'moved', from: 'old/deep/b.excalidraw', to: 'new/deep/b.excalidraw' },
    ])
    expect(prefs().get().favorites).toEqual(['new/deep/b.excalidraw'])
    expect(prefs().get().expanded).toEqual(['new', 'new/deep'])
  })

  test('a name already taken fails that drawing only, and the rest still move', async () => {
    await seed(ws.workspace, ['a.excalidraw', 'b.excalidraw', 'x/a.excalidraw'])
    const { result } = renderHook(() => useDrawActions(), { wrapper })

    await act(async () => {
      await result.current.move(['a.excalidraw', 'b.excalidraw'], 'x')
    })

    expect(events).toEqual([{ type: 'moved', from: 'b.excalidraw', to: 'x/b.excalidraw' }])
    expect((await ws.workspace.list()).drawings.map((entry) => entry.id)).toEqual([
      'a.excalidraw',
      'x/a.excalidraw',
      'x/b.excalidraw',
    ])
  })

  test('a drawing selected with its own folder goes with the folder, once', async () => {
    await seed(ws.workspace, ['a/x.excalidraw', 'a/y.excalidraw', 'b/z.excalidraw'])
    const { result } = renderHook(() => useDrawActions(), { wrapper })

    await act(async () => {
      await result.current.move(['a/x.excalidraw', 'a'], 'b')
    })

    expect((await ws.workspace.list()).drawings.map((entry) => entry.id)).toEqual([
      'b/a/x.excalidraw',
      'b/a/y.excalidraw',
      'b/z.excalidraw',
    ])
    expect(events).toHaveLength(2)
  })

  test('a folder whose name ends in .excalidraw follows its own rename', async () => {
    const { result } = renderHook(() => ({ actions: useDrawActions(), list: useDrawList() }), {
      wrapper,
    })
    await act(() => result.current.actions.createFolder({ parent: '' }))

    await act(() => result.current.actions.rename('New folder', 'odd.excalidraw'))
    expect([...result.current.list.sessionFolders]).toEqual(['odd.excalidraw'])

    await act(() => result.current.actions.rename('odd.excalidraw', 'plain'))
    expect([...result.current.list.sessionFolders]).toEqual(['plain'])
  })

  test('a folder does not move into itself', async () => {
    await seed(ws.workspace, ['x/a.excalidraw'])
    const { result } = renderHook(() => useDrawActions(), { wrapper })

    await act(async () => {
      await result.current.move(['x'], 'x')
    })

    expect(events).toEqual([])
    expect(ws.calls.filter((call) => call.startsWith('move('))).toEqual([])
  })
})

describe('trash and restore', () => {
  test('trash goes to the trash and restore brings it back, each with its event', async () => {
    await seed(ws.workspace, ['a.excalidraw', 'x/b.excalidraw'])
    const { result } = renderHook(() => useDrawActions(), { wrapper })

    await act(async () => {
      await result.current.trash(['a.excalidraw', 'x'])
    })
    expect((await ws.workspace.list()).drawings).toEqual([])
    expect((await ws.workspace.list({ trash: true })).drawings.map((entry) => entry.id)).toEqual([
      'a.excalidraw',
      'x/b.excalidraw',
    ])

    await act(async () => {
      await result.current.restore(['a.excalidraw'])
    })
    expect(events).toEqual([
      { type: 'trashed', id: 'a.excalidraw' },
      { type: 'trashed', id: 'x/b.excalidraw' },
      { type: 'restored', id: 'a.excalidraw' },
    ])
    expect((await ws.workspace.list()).drawings.map((entry) => entry.id)).toEqual(['a.excalidraw'])
    expect(ws.calls.filter((call) => /delete|remove|purge|destroy/i.test(call))).toEqual([])
  })
})

describe('the trash toast', () => {
  test('says Moved to trash and its Undo restores', async () => {
    // Toasts of the tests before sit in basalt-ui's queue until a host connects: let one take them and go.
    render(<ToastHost />).unmount()
    await seed(ws.workspace, ['a.excalidraw'])
    let actions: ReturnType<typeof useDrawActions> | undefined
    const Probe = () => {
      actions = useDrawActions()
      return null
    }
    render(
      <DrawProvider workspace={ws.workspace} storage={storage} toasts>
        <Probe />
      </DrawProvider>,
    )

    await act(async () => {
      await actions?.trash(['a.excalidraw'])
    })
    const body = within(document.body)
    expect((await body.findAllByText('Moved to trash')).length).toBeGreaterThan(0)
    await act(async () => {
      fireEvent.click(await body.findByRole('button', { name: /undo/i }))
    })

    await waitFor(() => expect(events.map((event) => event.type)).toEqual(['trashed', 'restored']))
    expect((await ws.workspace.list()).drawings.map((entry) => entry.id)).toEqual(['a.excalidraw'])
  })
})

describe('creating', () => {
  test('a new drawing is an empty v2 document with a free name', async () => {
    const { result } = renderHook(() => useDrawActions(), { wrapper })

    const first = await act(() => result.current.create({ folder: 'x' }))
    const second = await act(() => result.current.create({ folder: 'x' }))

    expect([first, second]).toEqual(['x/Untitled.excalidraw', 'x/Untitled 2.excalidraw'])
    const { doc } = await ws.workspace.read('x/Untitled.excalidraw')
    expect(doc).toMatchObject({ type: 'excalidraw', version: 2, elements: [] })
  })

  test('a folder that cannot be made says why and returns nothing', async () => {
    const failing = { ...ws.workspace, list: () => Promise.reject(new Error('storage is gone')) }
    const { result } = renderHook(() => useDrawActions(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <DrawProvider workspace={failing} storage={storage}>
          {children}
        </DrawProvider>
      ),
    })

    expect(await act(() => result.current.createFolder({ parent: '' }))).toBeUndefined()
  })

  test('a folder is for this session only: the workspace is not asked to keep it', async () => {
    await seed(ws.workspace, ['a.excalidraw'])
    ws.calls.length = 0
    const { result } = renderHook(() => ({ actions: useDrawActions(), list: useDrawList() }), {
      wrapper,
    })

    const path = await act(() => result.current.actions.createFolder({ parent: '' }))

    expect(path).toBe('New folder')
    expect([...result.current.list.sessionFolders]).toEqual(['New folder'])
    expect(ws.calls.filter((call) => call.startsWith('mkdir('))).toEqual([])
  })
})

describe('the list', () => {
  test('an entry created outside shows within 10 s', async () => {
    jest.useFakeTimers()
    await seed(ws.workspace, ['a.excalidraw'])
    const { result } = renderHook(() => useDrawList(), { wrapper })
    await act(async () => {
      await Promise.resolve()
    })
    expect(result.current.listing?.drawings.map((entry) => entry.id)).toEqual(['a.excalidraw'])

    // An agent writes a file; nothing in the page knows.
    await seed(ws.workspace, ['agent.excalidraw'])
    await act(async () => {
      jest.advanceTimersByTime(LIST_INTERVAL_MS - 1)
      await Promise.resolve()
    })
    expect(result.current.listing?.drawings.map((entry) => entry.id)).toEqual(['a.excalidraw'])

    await act(async () => {
      jest.advanceTimersByTime(1)
      await Promise.resolve()
    })
    expect(result.current.listing?.drawings.map((entry) => entry.id)).toEqual([
      'a.excalidraw',
      'agent.excalidraw',
    ])
  })

  test('the window taking focus asks again', async () => {
    await seed(ws.workspace, ['a.excalidraw'])
    const { result } = renderHook(() => useDrawList(), { wrapper })
    await act(async () => {
      await Promise.resolve()
    })
    await seed(ws.workspace, ['b.excalidraw'])

    await act(async () => {
      window.dispatchEvent(new window.Event('focus'))
      await Promise.resolve()
    })

    expect(result.current.listing?.drawings.map((entry) => entry.id)).toEqual([
      'a.excalidraw',
      'b.excalidraw',
    ])
  })
})
