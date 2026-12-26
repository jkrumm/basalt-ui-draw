import '../setup/dom'
import { describe, expect, test } from 'bun:test'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { Engine } from '../../src/react/canvas/engine.js'
import { applyStyle } from '../../src/react/chrome/apply.js'
import { resetDrawing } from '../../src/react/chrome/MainMenu.js'
import { chromeCanvasProps } from '../../src/react/chrome/slots.js'
import { readChromeState } from '../../src/react/chrome/state.js'

const IMMEDIATELY = 'immediately'
const engine = {
  CaptureUpdateAction: { IMMEDIATELY },
  newElementWith: (element: ExcalidrawElement, updates: object) => ({
    ...element,
    ...updates,
    version: element.version + 1,
  }),
} as unknown as Pick<Engine, 'newElementWith' | 'CaptureUpdateAction'>

const element = (id: string, fields: Partial<ExcalidrawElement> = {}): ExcalidrawElement =>
  ({
    id,
    isDeleted: false,
    strokeColor: '#111111',
    backgroundColor: 'transparent',
    strokeWidth: 2,
    strokeStyle: 'solid',
    roughness: 0,
    opacity: 100,
    version: 1,
    ...fields,
  }) as ExcalidrawElement

const appState = (selected: string[]) =>
  ({
    activeTool: { type: 'selection' },
    selectedElementIds: Object.fromEntries(selected.map((id) => [id, true])),
    currentItemStrokeColor: '#222222',
    currentItemBackgroundColor: 'transparent',
    currentItemStrokeWidthKey: 'bold',
    currentItemStrokeStyle: 'dashed',
    currentItemRoughness: 1,
    viewModeEnabled: false,
    currentItemOpacity: 50,
  }) as Parameters<typeof readChromeState>[1]

function fakeApi(elements: ExcalidrawElement[], selected: string[]) {
  const calls: unknown[] = []
  return {
    calls,
    api: {
      getAppState: () => appState(selected),
      getSceneElementsIncludingDeleted: () => elements,
      updateScene: (scene: unknown) => void calls.push(scene),
    } as unknown as Parameters<typeof applyStyle>[0],
  }
}

describe('readChromeState', () => {
  test('with a selection: the shared value of each property, and null where they differ', () => {
    const state = readChromeState(
      [element('a'), element('b', { strokeColor: '#ff0000' }), element('c', { isDeleted: true })],
      appState(['a', 'b', 'c']),
    )
    expect(state).toMatchObject({
      tool: 'selection',
      selected: 2,
      strokeColor: null,
      strokeWidth: 2,
      strokeStyle: 'solid',
    })
  })

  test('with nothing selected: what the next shape is drawn with', () => {
    expect(readChromeState([element('a')], appState([]))).toEqual({
      tool: 'selection',
      selected: 0,
      viewMode: false,
      strokeColor: '#222222',
      backgroundColor: 'transparent',
      strokeWidth: 4,
      strokeStyle: 'dashed',
      roughness: 1,
      opacity: 50,
    })
  })
})

describe('applyStyle', () => {
  test('replaces each selected element by a copy with a bumped version, as one undo step', () => {
    const a = element('a')
    const b = element('b')
    const { api, calls } = fakeApi([a, b], ['a'])
    applyStyle(api, engine, { strokeColor: '#ff0000' })
    const [scene] = calls as { elements: ExcalidrawElement[]; captureUpdate: string }[]
    expect(scene?.captureUpdate).toBe(IMMEDIATELY)
    expect(scene?.elements[0]).toMatchObject({ id: 'a', strokeColor: '#ff0000', version: 2 })
    expect(scene?.elements[1]).toBe(b)
  })

  test("stroke colour and opacity reach a selected shape's label, the rest does not", () => {
    const label = element('t', { type: 'text', containerId: 'a' } as Partial<ExcalidrawElement>)
    const other = element('u', { type: 'text', containerId: 'b' } as Partial<ExcalidrawElement>)
    const { api, calls } = fakeApi([element('a'), label, element('b'), other], ['a'])
    applyStyle(api, engine, { strokeColor: '#ff0000', opacity: 30, strokeWidth: 4 })
    const [scene] = calls as { elements: ExcalidrawElement[] }[]
    expect(scene?.elements[1]).toMatchObject({
      strokeColor: '#ff0000',
      opacity: 30,
      strokeWidth: 2,
    })
    expect(scene?.elements[3]).toBe(other)
  })

  test('a patch with neither leaves the label as it is', () => {
    const label = element('t', { type: 'text', containerId: 'a' } as Partial<ExcalidrawElement>)
    const { api, calls } = fakeApi([element('a'), label], ['a'])
    applyStyle(api, engine, { strokeWidth: 4 })
    const [scene] = calls as { elements: ExcalidrawElement[] }[]
    expect(scene?.elements[1]).toBe(label)
  })

  test('with nothing selected, writes only the next-shape settings', () => {
    const { api, calls } = fakeApi([element('a')], [])
    applyStyle(api, engine, { strokeWidth: 4, opacity: 30 })
    expect(calls).toEqual([
      { appState: { currentItemStrokeWidthKey: 'bold', currentItemOpacity: 30 } },
    ])
  })
})

describe('resetDrawing', () => {
  test('leaves no element at all, as one undo step', () => {
    const calls: unknown[] = []
    resetDrawing({ updateScene: (scene: unknown) => void calls.push(scene) } as never, engine)
    expect(calls).toEqual([
      {
        elements: [],
        appState: { selectedElementIds: {}, showWelcomeScreen: true },
        captureUpdate: IMMEDIATELY,
      },
    ])
  })
})

describe('chromeCanvasProps', () => {
  test('keeps only the zoom control of the engine and nothing in the top right by default', () => {
    const props = chromeCanvasProps({})
    expect(props.ui).toEqual({ enabled: { zoom: true } })
    expect(props.renderTopRightUI?.(false, {} as never)).toBeNull()
  })

  test('the top right holds the host slot', () => {
    const props = chromeCanvasProps({ topRightExtra: 'x' })
    expect(props.renderTopRightUI?.(false, {} as never)).not.toBeNull()
  })
})
