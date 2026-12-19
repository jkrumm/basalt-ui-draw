import '../setup/dom'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  waitFor,
  within,
} from '@testing-library/react'
import { createMemoryWorkspace } from '../../src/core/index.js'
import type { DrawingElement, DrawingFile, Workspace } from '../../src/core/index.js'
import {
  DrawProvider,
  DrawSearch,
  SEARCH_DEBOUNCE_MS,
  drawPaletteSource,
  useDrawSearch,
} from '../../src/react/index.js'
import { createDrawSearcher } from '../../src/react/find/searcher.js'
import { spied, storage } from './support.js'
import type { Spied } from './support.js'
import type { ReactNode } from 'react'
import { inAppHref } from 'basalt-ui'

const text = (id: string, content: string): DrawingElement => ({
  id,
  type: 'text',
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  version: 1,
  versionNonce: 1,
  isDeleted: false,
  text: content,
})

const drawing = (...texts: string[]): DrawingFile => ({
  type: 'excalidraw',
  version: 2,
  elements: texts.map((content, at) => text(`e${at}`, content)),
  appState: {},
  files: {},
})

let ws: Spied

const wrapper = ({ children }: { children: ReactNode }) => (
  <DrawProvider workspace={ws.workspace} storage={storage}>
    {children}
  </DrawProvider>
)

/** Three drawings; "zeppelin" sits in one text element of one of them. */
async function seedThree(workspace: Workspace): Promise<void> {
  await workspace.save('a.excalidraw', drawing('Login', 'Token check'), null)
  await workspace.save('b.excalidraw', drawing('Database', 'A zeppelin for the pipeline'), null)
  await workspace.save('c.excalidraw', drawing('Cache', 'Eviction'), null)
}

/** A workspace whose reads and list wait for `release()`: a search that is in flight, held there. */
function gated(inner: Workspace, on: 'list' | 'read'): { workspace: Workspace; release(): void } {
  let release = (): void => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const workspace = new Proxy(inner, {
    get(target, name, receiver) {
      const value: unknown = Reflect.get(target, name, receiver)
      if (name !== on || typeof value !== 'function') return value
      // The call happens now and its answer is held: what it read is as old as the call.
      return async (...args: unknown[]) => {
        const answer = (value as (...a: unknown[]) => unknown).apply(target, args)
        await gate
        return answer
      }
    },
  })
  return { workspace, release: () => release() }
}

const ui = () => within(document.body)

async function type(input: HTMLElement, value: string): Promise<void> {
  // React's change polyfill (happy-dom has no oninput) watches an input only once it has the focus.
  await act(async () => {
    input.focus()
  })
  await act(async () => {
    fireEvent.change(input, { target: { value } })
    fireEvent.keyUp(input, { key: 'x', code: 'KeyX' })
  })
}

afterEach(() => {
  // The shared setup's cleanup is registered once for the process, so each file that mounts says it itself.
  cleanup()
})

beforeEach(() => {
  storage.clear()
  ws = spied()
})

describe('useDrawSearch', () => {
  test('a word in one text element of one drawing finds that drawing first, with the word in its snippet', async () => {
    await seedThree(ws.workspace)
    const { result } = renderHook(() => useDrawSearch('zeppelin'), { wrapper })

    await waitFor(() => expect(result.current.results.length).toBeGreaterThan(0))

    const [first] = result.current.results
    expect(first?.id).toBe('b.excalidraw')
    expect(first?.snippet.toLowerCase()).toContain('zeppelin')
    expect(first?.title).toBe('b')
    expect(result.current.results).toHaveLength(1)
  })

  test('a name matches too', async () => {
    await seedThree(ws.workspace)
    const { result } = renderHook(() => useDrawSearch('c'), { wrapper })

    await waitFor(() => expect(result.current.results[0]?.id).toBe('c.excalidraw'))
  })

  test('a blank query finds nothing and asks the workspace nothing', async () => {
    await seedThree(ws.workspace)
    ws.calls.length = 0
    const { result } = renderHook(() => useDrawSearch('   '), { wrapper })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, SEARCH_DEBOUNCE_MS + 50))
    })

    expect(result.current.results).toEqual([])
    expect(ws.calls).toEqual([])
  })

  test('a second query aborts the first and only its answer is shown', async () => {
    await seedThree(ws.workspace)
    const held = gated(ws.workspace, 'list')
    const { result, rerender } = renderHook(({ q }) => useDrawSearch(q), {
      initialProps: { q: 'login' },
      wrapper: ({ children }: { children: ReactNode }) => (
        <DrawProvider workspace={held.workspace} storage={storage}>
          {children}
        </DrawProvider>
      ),
    })
    // The first query has rested and is in flight, waiting on the workspace.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, SEARCH_DEBOUNCE_MS + 50))
    })
    expect(result.current.pending).toBe(true)

    rerender({ q: 'zeppelin' })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, SEARCH_DEBOUNCE_MS + 50))
    })
    await act(async () => {
      held.release()
    })

    await waitFor(() => expect(result.current.results[0]?.id).toBe('b.excalidraw'))
    expect(result.current.results.map((hit) => hit.id)).not.toContain('a.excalidraw')
  })

  test('a query that changes before it rests is never sent', async () => {
    await seedThree(ws.workspace)
    ws.calls.length = 0
    const { result, rerender } = renderHook(({ q }) => useDrawSearch(q), {
      initialProps: { q: 'z' },
      wrapper,
    })
    rerender({ q: 'ze' })
    rerender({ q: 'zeppelin' })

    await waitFor(() => expect(result.current.results[0]?.id).toBe('b.excalidraw'))
    expect(ws.calls.filter((call) => call.startsWith('list('))).toHaveLength(1)
  })
})

describe('the index', () => {
  test('a search aborted before it is answered rejects with the abort', async () => {
    await seedThree(ws.workspace)
    const searcher = createDrawSearcher(ws.workspace)
    const first = new AbortController()
    const pending = searcher.search('zeppelin', { signal: first.signal })
    first.abort()

    await expect(pending).rejects.toBeDefined()
    const second = await searcher.search('zeppelin', { signal: new AbortController().signal })
    expect(second[0]?.id).toBe('b.excalidraw')
  })

  test('the index is built once and later reads only the drawings whose rev changed', async () => {
    await seedThree(ws.workspace)
    const searcher = createDrawSearcher(ws.workspace)
    const signal = new AbortController().signal
    await searcher.search('zeppelin', { signal })
    expect(ws.calls.filter((call) => call.startsWith('read('))).toHaveLength(3)

    ws.calls.length = 0
    await searcher.search('zeppelin', { signal })
    expect(ws.calls.filter((call) => call.startsWith('read('))).toEqual([])

    const { rev } = await ws.workspace.read('c.excalidraw')
    await ws.workspace.save('c.excalidraw', drawing('Cache', 'zeppelin too'), rev)
    ws.calls.length = 0
    const hits = await searcher.search('zeppelin', { signal })

    expect(ws.calls.filter((call) => call.startsWith('read('))).toEqual(['read(c.excalidraw)'])
    expect(hits.map((hit) => hit.id).toSorted()).toEqual(['b.excalidraw', 'c.excalidraw'])
  })

  test('a query that arrives while the index builds sees what was saved after the build began', async () => {
    await seedThree(ws.workspace)
    const held = gated(ws.workspace, 'list')
    const searcher = createDrawSearcher(held.workspace)
    const signal = new AbortController().signal
    const first = searcher.search('login', { signal })

    // The running build took its list before this save, and holds its answer until released.
    await ws.workspace.save('d.excalidraw', drawing('Kubernetes'), null)
    const second = searcher.search('kubernetes', { signal })
    held.release()

    expect((await first).map((hit) => hit.id)).toEqual(['a.excalidraw'])
    expect((await second).map((hit) => hit.id)).toEqual(['d.excalidraw'])
  })

  test('a drawing that was trashed leaves the results', async () => {
    await seedThree(ws.workspace)
    const searcher = createDrawSearcher(ws.workspace)
    const signal = new AbortController().signal
    expect(await searcher.search('zeppelin', { signal })).toHaveLength(1)

    await ws.workspace.trash('b.excalidraw')

    expect(await searcher.search('zeppelin', { signal })).toEqual([])
  })
})

describe('the palette source', () => {
  test('is the Drawings source and maps a hit to a row that opens the drawing', async () => {
    await seedThree(ws.workspace)
    const source = drawPaletteSource({
      workspace: ws.workspace,
      hrefFor: (id) => inAppHref(`/d/${encodeURIComponent(id)}`),
    })

    const rows = await source.search('zeppelin', new AbortController().signal)

    expect([source.id, source.label, source.limit, source.recents]).toEqual([
      'draw-drawings',
      'Drawings',
      8,
      5,
    ])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      id: 'b.excalidraw',
      title: 'b',
      kind: 'Drawing',
      to: '/d/b.excalidraw',
    })
    expect(rows[0]?.detail?.toLowerCase()).toContain('zeppelin')
  })

  test('a drawing in a folder carries the folder, so same-named drawings are told apart', async () => {
    await ws.workspace.save('q1/untitled.excalidraw', drawing('Plan'), null)
    await ws.workspace.save('untitled.excalidraw', drawing('Plan'), null)
    const source = drawPaletteSource({
      workspace: ws.workspace,
      hrefFor: (id) => inAppHref(`/d/${id}`),
    })

    const rows = await source.search('untitled', new AbortController().signal)

    expect(rows.map((row) => [row.id, row.reference])).toEqual([
      ['q1/untitled.excalidraw', 'q1'],
      ['untitled.excalidraw', undefined],
    ])
  })

  test('returns at most 8 results', async () => {
    const inner = createMemoryWorkspace()
    for (let n = 1; n <= 12; n += 1) {
      await inner.save(`d${n}.excalidraw`, drawing(`shared word ${n}`), null)
    }
    const source = drawPaletteSource({
      workspace: inner,
      hrefFor: (id) => inAppHref(`/d/${id}`),
    })

    const rows = await source.search('shared', new AbortController().signal)

    expect(rows).toHaveLength(8)
  })

  test('a query aborted in flight rejects, so the palette drops it', async () => {
    await seedThree(ws.workspace)
    const source = drawPaletteSource({
      workspace: ws.workspace,
      hrefFor: (id) => inAppHref(`/d/${id}`),
    })
    const controller = new AbortController()
    const pending = source.search('zeppelin', controller.signal)
    controller.abort()

    await expect(pending).rejects.toBeDefined()
  })
})

describe('DrawSearch', () => {
  const mount = (onOpen: (id: string) => void) =>
    render(
      <DrawProvider workspace={ws.workspace} storage={storage}>
        <DrawSearch onOpen={onOpen} />
      </DrawProvider>,
    )

  test('lists a result with the match marked, and Enter opens the first', async () => {
    await seedThree(ws.workspace)
    const opened: string[] = []
    mount((id) => opened.push(id))

    const box = ui().getByRole('searchbox')
    await type(box, 'zeppelin')

    const result = await ui().findByRole('button', { name: /zeppelin/i })
    expect(within(result).getByText('b')).toBeTruthy()
    const marked = result.querySelector('mark')
    expect(marked?.textContent?.toLowerCase()).toBe('zeppelin')

    await act(async () => {
      fireEvent.keyDown(box, { key: 'Enter', code: 'Enter' })
    })
    expect(opened).toEqual(['b.excalidraw'])
  })

  test('a result names its folder, so two drawings of one name can be told apart', async () => {
    await ws.workspace.save('q1/untitled.excalidraw', drawing('Plan'), null)
    await ws.workspace.save('q2/untitled.excalidraw', drawing('Plan'), null)
    mount(() => {})

    await type(ui().getByRole('searchbox'), 'untitled')

    const rows = await ui().findAllByRole('button', { name: /untitled/ })
    expect(rows).toHaveLength(2)
    expect(rows.map((row) => /q[12]/.exec(row.textContent ?? '')?.[0]).toSorted()).toEqual([
      'q1',
      'q2',
    ])
  })

  test('clicking a result opens it', async () => {
    await seedThree(ws.workspace)
    const opened: string[] = []
    mount((id) => opened.push(id))

    await type(ui().getByRole('searchbox'), 'zeppelin')
    const result = await ui().findByRole('button', { name: /zeppelin/i })
    await act(async () => {
      fireEvent.click(result)
    })

    expect(opened).toEqual(['b.excalidraw'])
  })

  test('Escape clears the field and the results', async () => {
    await seedThree(ws.workspace)
    mount(() => {})
    const box = ui().getByRole('searchbox') as HTMLInputElement
    await type(box, 'zeppelin')
    await ui().findByRole('button', { name: /zeppelin/i })

    await act(async () => {
      fireEvent.keyDown(box, { key: 'Escape', code: 'Escape' })
    })

    expect(box.value).toBe('')
    await waitFor(() => expect(ui().queryByRole('button', { name: /zeppelin/i })).toBeNull())
  })

  test('a composing Enter opens nothing', async () => {
    await seedThree(ws.workspace)
    const opened: string[] = []
    mount((id) => opened.push(id))
    const box = ui().getByRole('searchbox')
    await type(box, 'zeppelin')
    await ui().findByRole('button', { name: /zeppelin/i })

    await act(async () => {
      fireEvent.keyDown(box, { key: 'Enter', code: 'Enter', isComposing: true, keyCode: 229 })
    })

    expect(opened).toEqual([])
  })

  test('a query nothing matches says so', async () => {
    await seedThree(ws.workspace)
    mount(() => {})

    await type(ui().getByRole('searchbox'), 'qqqqqq')

    await ui().findByText(/No drawing's name or text has qqqqqq/)
  })

  test('says "Indexing N drawings" while the index builds', async () => {
    await seedThree(ws.workspace)
    const held = gated(ws.workspace, 'read')
    render(
      <DrawProvider workspace={held.workspace} storage={storage}>
        <DrawSearch onOpen={() => {}} />
      </DrawProvider>,
    )

    await type(ui().getByRole('searchbox'), 'zeppelin')
    await ui().findByText('Indexing 3 drawings')
    await act(async () => {
      held.release()
    })

    await waitFor(() => expect(ui().queryByText(/Indexing/)).toBeNull())
    await ui().findByRole('button', { name: /zeppelin/i })
  })
})
