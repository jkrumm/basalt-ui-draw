// before the DOM: the package's core (its `dist` copy for the server's tests, its `src` copy for the fs tests) captures `setTimeout`
// when it loads, and the tests that run after this file must get the process's own, not happy-dom's. Every test file of the repo shares this one storage: basalt-ui keeps a tree's state
// per key for the whole process.
import { createMemoryWorkspace } from 'basalt-ui-draw/core'
import { storage } from '../../../packages/basalt-ui-draw/tests/react/support'
import { registerDom, unregisterDom } from './setup/dom'
import { WAIT_MS } from '../../../packages/basalt-ui-draw/tests/setup/budget'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from 'bun:test'
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import type { DrawingFile, Workspace } from 'basalt-ui-draw/core'
import { fileURLToPath } from 'node:url'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRoute,
  createRootRoute,
  createRouter,
} from '@tanstack/react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BasaltProvider, routerDefaults } from 'basalt-ui/router'
import { AppShell } from 'basalt-ui/shell'
import { useEffect, useRef } from 'react'
import type { ReactElement, ReactNode } from 'react'

registerDom()
// HomePage reads the session, and Better Auth's client reads the page's origin when it is loaded.
;(window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
  'https://draw.example.com/',
)

// The page reads its session from its own origin, which does not resolve here: that origin answers signed out
const realFetch = globalThis.fetch
beforeAll(() => {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const href = input instanceof Request ? input.url : String(input)
    if (new URL(href, 'https://draw.example.com/').origin !== 'https://draw.example.com') {
      return realFetch(input, init)
    }
    return Response.json(null, { status: 401 })
  }) as typeof fetch
})

// happy-dom has no popover API, which the tab's context menu calls
Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} })

// The editor is the one thing the test does not run: a stand-in that renders what the page hands it (the menu
// entries, the top-right slot, the chrome's children) and reports a small API, as the package's own tests do.
type Listener = (elements?: unknown[], appState?: unknown, files?: unknown) => void

/** Tells the fake editor's listeners that the scene changed, as a stroke does. */
let drawn = (): void => {}

function FakeEditor(props: {
  viewModeEnabled?: boolean
  renderTopRightUI?: () => ReactNode
  onExcalidrawAPI?: (api: unknown) => void
  onInitialize?: (api: unknown) => void
  children?: ReactNode
}): ReactElement {
  const view = props.viewModeEnabled ?? false
  const state = useRef({ view })
  state.current.view = view
  const listeners = useRef(new Set<Listener>())
  const told = useRef(view)
  const api = useRef({
    onChange(callback: Listener) {
      listeners.current.add(callback)
      return () => void listeners.current.delete(callback)
    },
    getAppState: () => ({
      viewModeEnabled: state.current.view,
      activeTool: { type: 'selection' },
      selectedElementIds: {},
      currentItemStrokeColor: '#000000',
      currentItemBackgroundColor: 'transparent',
      currentItemStrokeWidthKey: 'thin',
      currentItemStrokeStyle: 'solid',
      currentItemRoughness: 0,
      currentItemOpacity: 100,
      gridModeEnabled: false,
    }),
    getSceneElements: () => [],
    getSceneElementsIncludingDeleted: () => [],
    getFiles: () => ({}),
    updateScene() {},
    updateLibrary: async () => [],
    setActiveTool() {},
    addFiles() {},
    isDestroyed: false,
  })
  drawn = () => {
    for (const listener of listeners.current) listener([], api.current.getAppState(), {})
  }
  const { onExcalidrawAPI, onInitialize } = props
  useEffect(() => {
    onExcalidrawAPI?.(api.current)
    onInitialize?.(api.current)
  }, [onExcalidrawAPI, onInitialize])
  // the editor tells its listeners when view mode changes
  useEffect(() => {
    if (told.current === view) return
    told.current = view
    for (const listener of listeners.current) listener([], api.current.getAppState(), {})
  }, [view])
  return (
    <div data-testid="editor">
      {props.renderTopRightUI?.()}
      {props.children}
    </div>
  )
}

const MainMenu = Object.assign(
  ({ children }: { children?: ReactNode }) => <div role="menu">{children}</div>,
  {
    Item: ({ children, onSelect }: { children?: ReactNode; onSelect?: () => void }) => (
      <button type="button" role="menuitem" onClick={onSelect}>
        {children}
      </button>
    ),
    Separator: () => null,
    DefaultItems: { SearchMenu: () => null, Help: () => null, ChangeCanvasBackground: () => null },
  },
)
const WelcomeScreen = Object.assign(() => null, {
  Hints: { MenuHint: () => null, ToolbarHint: () => null },
  Center: () => null,
})

const engine = {
  Excalidraw: FakeEditor,
  MainMenu,
  WelcomeScreen,
  Footer: ({ children }: { children?: ReactNode }) => <footer>{children}</footer>,
  DefaultSidebar: () => null,
  FONT_FAMILY: { Nunito: 6, Excalifont: 5 },
  CaptureUpdateAction: { NEVER: 'NEVER', IMMEDIATELY: 'IMMEDIATELY', EVENTUALLY: 'EVENTUALLY' },
  serializeAsJSON: () => '{"type":"excalidraw","version":2,"elements":[],"appState":{},"files":{}}',
  restoreElements: (elements: unknown) => elements,
  reconcileElements: (local: unknown) => local,
  exportScene: async () => new Blob(['png']),
}

// The app imports the package's built files: the editor loader is the one module replaced.
const enginePath = fileURLToPath(
  new URL('./canvas/engine.js', import.meta.resolve('basalt-ui-draw/react')),
)
const original = { ...(await import(enginePath)) }
mock.module(enginePath, () => ({ ...original, loadEngine: async () => engine }))
afterAll(async () => {
  mock.module(enginePath, () => original)
  globalThis.fetch = realFetch
  await unregisterDom()
})

const { DrawProvider } = await import('basalt-ui-draw/react')
const { DrawPage } = await import('../src/components/draw-page')
const { TrashPage } = await import('../src/components/trash-page')
const { HomePage } = await import('../src/components/home-page')
const { browserDetails } = await import('../src/lib/details')
const { saveAsNew } = await import('../src/lib/new-drawing')
const { railBlocks } = await import('../src/rail')
const { NAV } = await import('../src/nav')

const doc = (text?: string): DrawingFile => ({
  type: 'excalidraw',
  version: 2,
  elements:
    text === undefined
      ? []
      : [
          {
            id: 't1',
            type: 'text',
            x: 0,
            y: 0,
            width: 100,
            height: 20,
            version: 1,
            versionNonce: 1,
            isDeleted: false,
            text,
            originalText: text,
          } as unknown as DrawingFile['elements'][number],
        ],
  appState: {},
  files: {},
})

let workspace: Workspace
const ui = () => within(document.body)

/** The px of a width query's bound, in `px` or `em` (16 px each, as basalt-ui writes them). */
function bound(query: string, edge: 'max' | 'min'): number | undefined {
  const found = new RegExp(`${edge}-width: ([\\d.]+)(px|em)`).exec(query)
  if (found === null) return undefined
  return Number(found[1]) * (found[2] === 'em' ? 16 : 1)
}

/** Whether a width query (`max-width`, `min-width`) holds on a screen of `width` px; any other query does not. */
function fits(query: string, width: number): boolean {
  const max = bound(query, 'max')
  const min = bound(query, 'min')
  if (max === undefined && min === undefined) return false
  return (max === undefined || width <= max) && (min === undefined || width >= min)
}

/** A screen of a set width, as the phone hook and the aside's dock query ask matchMedia for it. */
const real = window.matchMedia
function screenOf(width: number): void {
  window.matchMedia = (query: string) =>
    ({
      matches: fits(query, width),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList
}

describe('the web app', () => {
  beforeEach(async () => {
    storage.clear()
    workspace = createMemoryWorkspace()
    await workspace.save('plan.excalidraw', doc('quarterly roadmap'), null)
    await workspace.save('sketch.excalidraw', doc(), null)
    screenOf(1280)
  })

  afterEach(() => {
    window.matchMedia = real
    storage.clear()
    cleanup()
  })

  /** The page inside the app's shell (its aside region is the shell's), on an in-memory router. */
  function mountPage(): ReturnType<typeof render> {
    const root = createRootRoute({
      component: () => (
        <DrawProvider workspace={workspace} storage={storage}>
          <AppShell
            nav={NAV}
            brand={{ name: 'Draw' }}
            blocks={railBlocks({ active: 'plan.excalidraw', onOpen: () => {} })}
          >
            <Outlet />
          </AppShell>
        </DrawProvider>
      ),
    })
    const page = createRoute({
      getParentRoute: () => root,
      path: '/d/$id',
      component: () => <DrawPage id="plan.excalidraw" onOpen={() => {}} />,
    })
    const router = createRouter({
      routeTree: root.addChildren([page]),
      history: createMemoryHistory({ initialEntries: ['/d/plan.excalidraw'] }),
    })
    return render(
      <QueryClientProvider client={new QueryClient()}>
        <BasaltProvider link={routerDefaults().link}>
          <RouterProvider router={router} />
        </BasaltProvider>
      </QueryClientProvider>,
    )
  }

  /** A page of one route inside the app's shell, as the root route composes it, on an in-memory router. */
  function mountRoute(options: {
    path: string
    page: () => ReactElement
    details?: boolean
  }): void {
    const root = createRootRoute({
      component: () => (
        <DrawProvider
          workspace={workspace}
          storage={storage}
          details={options.details === true ? browserDetails(workspace) : undefined}
        >
          <AppShell
            nav={NAV}
            brand={{ name: 'Draw' }}
            blocks={railBlocks({ active: undefined, onOpen: () => {} })}
          >
            <Outlet />
          </AppShell>
        </DrawProvider>
      ),
    })
    const routes = [options.path, '/trash'].map((path) =>
      createRoute({
        getParentRoute: () => root,
        path,
        component: path === options.path ? options.page : () => null,
      }),
    )
    const router = createRouter({
      routeTree: root.addChildren(routes),
      history: createMemoryHistory({ initialEntries: [options.path] }),
    })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <BasaltProvider link={routerDefaults().link}>
          <RouterProvider router={router} />
        </BasaltProvider>
      </QueryClientProvider>,
    )
  }

  describe('/', () => {
    test('has one New drawing button, one search field and the controls in the page bar', async () => {
      mountRoute({ path: '/', page: () => <HomePage view="all" /> })
      // the cards are the last to arrive: wait for one before reading the page
      const main = within(await ui().findByRole('main'))
      await main.findAllByText('plan')
      expect(main.getAllByRole('button', { name: 'New drawing' })).toHaveLength(1)
      // the rail's search sits outside the main region. The bar draws its one field twice, one per width (the
      // second in the line under the bar below the wide tier); either way the page holds one text field
      const fields = [
        ...ui()
          .getByRole('main')
          .querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([aria-hidden])'),
      ].filter((field) => field.closest('[data-slot=page-bar-search-line]') === null)
      expect(fields).toHaveLength(1)
      expect(fields[0]?.closest('[data-slot=page-bar-search]')).not.toBeNull()
      expect(main.getByRole('link', { name: 'Trash' })).toBeTruthy()
      expect(main.getAllByLabelText('Sort by').length).toBeGreaterThan(0)
      // the cards are in the content, below the bar
      expect(main.getAllByText('plan').length).toBeGreaterThan(0)
    })

    test("filters the drawings by the bar's field and keeps one New drawing button", async () => {
      mountRoute({ path: '/', page: () => <HomePage view="all" /> })
      const main = within(await ui().findByRole('main'))
      await main.findAllByText('plan')
      const box = main.getAllByRole('searchbox')[0]!
      await act(async () => box.focus())
      await act(async () => {
        fireEvent.change(box, { target: { value: 'sket' } })
        fireEvent.keyUp(box, { key: 'x', code: 'KeyX' })
      })
      await waitFor(() => expect(main.queryByText('plan')).toBeNull(), { timeout: WAIT_MS })
      expect(main.getByText('sketch')).toBeTruthy()
      expect(main.getAllByRole('button', { name: 'New drawing' })).toHaveLength(1)
    })

    test('an empty home still has one New drawing button', async () => {
      await workspace.trash('plan.excalidraw')
      await workspace.trash('sketch.excalidraw')
      mountRoute({ path: '/', page: () => <HomePage view="all" /> })
      const main = within(await ui().findByRole('main'))
      expect(await main.findByText('No drawings yet')).toBeTruthy()
      expect(main.getAllByRole('button', { name: 'New drawing' })).toHaveLength(1)
    })

    test('a card shows the count of live elements the details seam reads', async () => {
      mountRoute({ path: '/', page: () => <HomePage view="all" />, details: true })
      await waitFor(() => expect(ui().getByText(/\b1 element\b/)).toBeTruthy(), {
        timeout: WAIT_MS,
      })
      expect(ui().getByText(/\b0 elements\b/)).toBeTruthy()
    })
  })

  test.each(['recent', 'favorites'] as const)(
    'an empty vault on %s keeps one New drawing button',
    async (view) => {
      await workspace.trash('plan.excalidraw')
      await workspace.trash('sketch.excalidraw')
      mountRoute({ path: '/', page: () => <HomePage view={view} /> })
      const main = within(await ui().findByRole('main'))
      expect(await main.findByText('No drawings yet')).toBeTruthy()
      expect(main.getAllByRole('button', { name: 'New drawing' })).toHaveLength(1)
    },
  )

  describe('saveAsNew', () => {
    test('a name with unsaved changes held counts as taken', async () => {
      const held = ['Untitled.excalidraw']
      expect(await saveAsNew(workspace, doc(), 'Untitled', held)).toBe('Untitled 2.excalidraw')
    })
  })

  describe('browserDetails', () => {
    test('counts the elements that are not deleted and has no summary', async () => {
      const marked = doc('kept')
      marked.elements.push({ ...marked.elements[0]!, id: 't2', isDeleted: true })
      await workspace.save('marked.excalidraw', marked, null)
      expect(await browserDetails(workspace).get('marked.excalidraw', 'rev')).toEqual({
        elements: 1,
      })
    })

    test('a drawing that is not there rejects, so its card shows no count', async () => {
      await expect(browserDetails(workspace).get('gone.excalidraw', 'rev')).rejects.toThrow()
    })
  })

  describe('/d/<id>', () => {
    test("the open drawing's name is in the tab strip and nowhere else in the main region", async () => {
      mountPage()
      const main = within(await ui().findByRole('main'))
      await main.findByRole('tab', { name: /plan/ })
      expect(main.getAllByText('plan')).toHaveLength(1)
      expect(main.getByRole('tab', { name: /plan/ })).toBeTruthy()
      // one page bar: History and Move to trash, then the tab strip
      expect(main.getByRole('button', { name: 'History' })).toBeTruthy()
      expect(main.getByRole('button', { name: 'Move to trash' })).toBeTruthy()
      expect(main.queryByRole('heading', { name: 'plan' })).toBeNull()
    })

    test('shows the tab strip, History, and the Settings, Templates and Export entries', async () => {
      mountPage()
      // the editor and the tab strip load apart from each other: wait for both
      await ui().findByLabelText('Drawing tools')
      expect(await ui().findByRole('tab', { name: /plan/ })).toBeTruthy()
      expect(ui().getByRole('button', { name: 'History' })).toBeTruthy()
      expect(ui().getByRole('menuitem', { name: 'Canvas settings' })).toBeTruthy()
      expect(ui().getByRole('button', { name: /Templates/ })).toBeTruthy()
      expect(ui().getByRole('menuitem', { name: 'Export' })).toBeTruthy()
      // a wide screen edits at once: the tools show and there is no Edit button
      expect(ui().getByLabelText('Drawing tools')).toBeTruthy()
      expect(ui().queryByRole('button', { name: 'Edit' })).toBeNull()
    })

    test('Retry on a failed save writes the drawing again', async () => {
      const save = spyOn(workspace, 'save').mockRejectedValueOnce(new Error('the disk is full'))
      mountPage()
      await ui().findByLabelText('Drawing tools')
      act(() => drawn())
      const retry = await ui().findByRole('button', { name: 'Retry' }, { timeout: WAIT_MS })
      expect(save).toHaveBeenCalledTimes(1)
      fireEvent.click(retry)
      await waitFor(() => expect(save).toHaveBeenCalledTimes(2), { timeout: WAIT_MS })
    })

    test('on a phone it opens in view mode: an Edit button and no tools', async () => {
      screenOf(390)
      mountPage()
      const edit = await ui().findByRole('button', { name: 'Edit' })
      expect(ui().queryByLabelText('Drawing tools')).toBeNull()
      fireEvent.click(edit)
      expect(await ui().findByLabelText('Drawing tools')).toBeTruthy()
    })
  })

  describe('/trash', () => {
    test('lists a trashed drawing with its days left and a Restore button', async () => {
      await workspace.trash('sketch.excalidraw')
      render(
        <DrawProvider workspace={workspace} storage={storage}>
          <TrashPage />
        </DrawProvider>,
      )
      await waitFor(() => expect(ui().getByText('sketch')).toBeTruthy())
      expect(ui().getByText(/30 days left/)).toBeTruthy()
      expect(ui().getByRole('button', { name: 'Restore' })).toBeTruthy()
      // the drawing that is not trashed is not listed
      expect(ui().queryByText('plan')).toBeNull()
    })
  })

  describe('search', () => {
    test('finds a drawing by a word inside it', async () => {
      const [search] = railBlocks({ active: undefined, onOpen: () => {} })
      if (search?.kind !== 'custom') throw new Error('the rail has no search block')
      render(
        <DrawProvider workspace={workspace} storage={storage}>
          {search.render({ height: 600, sizeClass: 'expanded' })}
        </DrawProvider>,
      )
      const box = ui().getByRole('searchbox')
      // React's change polyfill (happy-dom has no oninput) watches an input only once it has the focus
      await act(async () => box.focus())
      await act(async () => {
        fireEvent.change(box, { target: { value: 'roadmap' } })
        fireEvent.keyUp(box, { key: 'x', code: 'KeyX' })
      })
      await waitFor(() => expect(ui().getByRole('list', { name: 'Search results' })).toBeTruthy(), {
        timeout: WAIT_MS,
      })
      expect(ui().getByText('plan')).toBeTruthy()
      expect(ui().queryByText('sketch')).toBeNull()
    })
  })
})
