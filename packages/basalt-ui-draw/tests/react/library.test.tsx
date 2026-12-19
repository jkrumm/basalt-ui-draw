import '../setup/dom'
import { afterEach, describe, expect, test } from 'bun:test'
import { act, cleanup, fireEvent, render, renderHook, within } from '@testing-library/react'
import type { ExcalidrawImperativeAPI, LibraryItem } from '@excalidraw/excalidraw/types'
import type { ReactNode } from 'react'
import { createMemoryWorkspace, validateDrawing } from '../../src/core/index.js'
import { mergeCanvasProps } from '../../src/react/canvas/extensions.js'
import type { CanvasProps } from '../../src/react/canvas/extensions.js'
import {
  DrawProvider,
  SettingsDialog,
  TemplateMenu,
  look,
  useDrawSettings,
  useLibrary,
} from '../../src/react/index.js'
import architecture from '../../src/react/library/basalt-architecture.json' with { type: 'json' }
import templates from '../../src/react/library/templates.json' with { type: 'json' }
import { drawPalette } from '../../src/react/theme/palette.js'
import { storage } from './support.js'

const workspace = createMemoryWorkspace()

const provider = ({ children }: { children: ReactNode }) => (
  <DrawProvider workspace={workspace} storage={storage}>
    {children}
  </DrawProvider>
)

const stored = <T,>(key: string): T | undefined => {
  const raw = storage.getItem(`basalt:${key}`)
  return raw === null ? undefined : (JSON.parse(raw) as { value: T }).value
}

const item = (id: string): LibraryItem => ({
  id,
  status: 'unpublished',
  created: 1,
  elements: [],
})

const libraryOf = (props: CanvasProps): readonly LibraryItem[] =>
  (props.initialData as { libraryItems: LibraryItem[] }).libraryItems

function fakeApi(gridModeEnabled = false) {
  const scenes: unknown[] = []
  const api = {
    isDestroyed: false,
    getAppState: () => ({ gridModeEnabled }),
    updateScene: (scene: unknown) => void scenes.push(scene),
  } as unknown as ExcalidrawImperativeAPI
  return { api, scenes }
}

afterEach(() => {
  cleanup()
  storage.removeItem('basalt:draw:library')
  storage.removeItem('basalt:draw:settings')
  look.reset()
})

/** Every value under a key that names a colour. */
function colours(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap((entry) => colours(entry))
  if (typeof value !== 'object' || value === null) return []
  return Object.entries(value).flatMap(([key, entry]) =>
    /color$/i.test(key) && typeof entry === 'string' ? [entry] : colours(entry),
  )
}

describe('the shipped files', () => {
  test('the library has exactly the eight shapes, each id prefixed basalt:', () => {
    expect(architecture.type).toBe('excalidrawlib')
    expect(architecture.version).toBe(2)
    expect(architecture.libraryItems.map((entry) => entry.name)).toEqual([
      'Service',
      'Database',
      'Queue',
      'Client',
      'User',
      'External system',
      'Boundary',
      'Labelled arrow',
    ])
    for (const entry of architecture.libraryItems) {
      expect(entry.id).toStartWith('basalt:')
      expect(validateDrawing({ type: 'excalidraw', version: 2, elements: entry.elements })).toEqual(
        [],
      )
    }
  })

  test("every colour of both files is one of the palette's", () => {
    const palette = drawPalette()
    const allowed = [palette.stroke, palette.fill, palette.background, ...palette.series]
    const used = colours([architecture, templates])
    expect(used.length).toBeGreaterThan(50)
    expect([...new Set(used)].filter((colour) => !allowed.includes(colour))).toEqual([])
  })

  test('each template is a valid version 2 drawing with element version 1', () => {
    expect(templates.map((entry) => entry.name)).toEqual([
      'Architecture overview',
      'Flow with decisions',
      'Blank with grid',
    ])
    for (const { doc } of templates) {
      expect(doc.type).toBe('excalidraw')
      expect(doc.version).toBe(2)
      expect(validateDrawing(doc)).toEqual([])
      for (const element of doc.elements) expect(element.version).toBe(1)
    }
  })
})

describe('useLibrary', () => {
  test('a user item is stored and a basalt: item is not', () => {
    const { result } = renderHook(useLibrary, { wrapper: provider })
    act(() => void result.current.onLibraryChange?.([item('basalt:service'), item('mine')]))
    expect(stored<LibraryItem[]>('draw:library')?.map((entry) => entry.id)).toEqual(['mine'])
  })

  test('the editor starts with the shipped set and then the stored items', () => {
    storage.setItem('basalt:draw:library', JSON.stringify({ v: 1, value: [item('mine')] }))
    const { result } = renderHook(useLibrary, { wrapper: provider })
    const ids = libraryOf(result.current).map((entry) => entry.id)
    expect(ids).toHaveLength(9)
    expect(ids[0]).toBe('basalt:service')
    expect(ids[8]).toBe('mine')
  })

  test("its initialData joins a document's own in one editor's props", () => {
    const { result } = renderHook(useLibrary, { wrapper: provider })
    const merged = mergeCanvasProps(result.current, {
      initialData: { elements: [], libraryItems: [item('mine')] },
    })
    expect(libraryOf(merged)).toHaveLength(9)
    expect(merged.initialData).toHaveProperty('elements', [])
    expect(() =>
      mergeCanvasProps({ initialData: { elements: [] } }, { initialData: { elements: [] } }),
    ).toThrow('initialData.elements is set by two parts')
  })
})

describe('mergeCanvasProps with initialData the editor resolves itself', () => {
  const library = { initialData: { libraryItems: [item('mine')] } }
  const scene = { elements: [] }
  type Source = CanvasProps['initialData']
  const resolved = async (source: Source): Promise<unknown> =>
    typeof source === 'function' ? source() : source

  test('a promise and a function are resolved, then combined', async () => {
    for (const initialData of [Promise.resolve(scene), () => scene, async () => scene]) {
      for (const parts of [
        [library, { initialData }],
        [{ initialData }, library],
      ] as CanvasProps[][]) {
        const merged = await resolved(mergeCanvasProps(...parts).initialData)
        expect(merged).toEqual({ ...scene, libraryItems: library.initialData.libraryItems })
      }
    }
  })

  test('null adds nothing', async () => {
    expect(mergeCanvasProps(library, { initialData: null }).initialData).toEqual(
      library.initialData,
    )
    expect(mergeCanvasProps({ initialData: null }, library).initialData).toEqual(
      library.initialData,
    )
    const deferred = mergeCanvasProps(library, { initialData: async () => null }).initialData
    expect(await resolved(deferred)).toEqual(library.initialData)
  })
})

describe('useDrawSettings', () => {
  test('applies grid off, size 20 and snap on at load, then each change', () => {
    const { result } = renderHook(useDrawSettings, { wrapper: provider })
    const { api, scenes } = fakeApi()
    act(() => void result.current.canvas.onInitialize?.(api))
    expect(scenes).toEqual([
      { appState: { gridModeEnabled: false, gridSize: 20, objectsSnapModeEnabled: true } },
    ])
    act(() => result.current.update({ grid: true }))
    act(() => result.current.update({ gridSize: 40 }))
    expect(scenes.slice(1)).toEqual([
      { appState: { gridModeEnabled: true } },
      { appState: { gridSize: 40 } },
    ])
    expect(stored<unknown>('draw:settings')).toEqual({ grid: true, gridSize: 40, snap: true })
  })

  test('a drawing that stores a grid keeps it at load', () => {
    const { result } = renderHook(useDrawSettings, { wrapper: provider })
    const { api, scenes } = fakeApi(true)
    act(() => void result.current.canvas.onInitialize?.(api))
    expect(scenes[0]).toHaveProperty('appState.gridModeEnabled', true)
  })
})

describe('SettingsDialog', () => {
  test('writes the stored settings and the one look store', () => {
    render(<SettingsDialog open />, { wrapper: provider })
    const page = within(document.body)
    fireEvent.click(page.getByRole('button', { name: 'Hand-drawn' }))
    fireEvent.click(page.getByRole('switch', { name: 'Grid' }))
    fireEvent.click(page.getByRole('button', { name: '10' }))
    fireEvent.click(page.getByRole('switch', { name: 'Snap to objects' }))
    expect(look.get()).toBe('hand-drawn')
    expect(stored<unknown>('draw:settings')).toEqual({ grid: true, gridSize: 10, snap: false })
  })
})

describe('TemplateMenu', () => {
  test('lists the three templates and hands over a copy of the picked one', async () => {
    const picked: [string, unknown][] = []
    render(<TemplateMenu onPick={(doc, name) => picked.push([name, doc])} />)
    const page = within(document.body)
    fireEvent.click(page.getByRole('button', { name: 'Templates' }))
    const items = await page.findAllByRole('menuitem')
    expect(items.map((entry) => entry.textContent)).toEqual(templates.map((entry) => entry.name))
    fireEvent.click(items[2]!)
    expect(picked).toEqual([['Blank with grid', templates[2]!.doc]])
    expect(picked[0]![1]).not.toBe(templates[2]!.doc)
  })
})
