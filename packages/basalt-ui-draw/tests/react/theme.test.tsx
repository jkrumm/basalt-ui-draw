import '../setup/dom'
import { act, fireEvent, render, within } from '@testing-library/react'
import { ToastHost } from 'basalt-ui/page'
import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BP, p } from 'basalt-ui/tokens'
import { applyLook, look, restyleScene, storesLook } from '../../src/react/theme/look.js'
import {
  displayData,
  displayPage,
  isDefaultPage,
  storedAppState,
  storedPageOf,
} from '../../src/react/theme/page.js'
import { DARK_FILTER } from '../../src/react/theme/dark-filter.js'
import { drawPalette } from '../../src/react/theme/palette.js'
import { CLEAN_STROKE, DEFAULT_STYLE, LOOKS, createMemoryWorkspace } from '../../src/core/index.js'
import type { DrawingElement, DrawingFile } from '../../src/core/index.js'
import { createAutosaver } from '../../src/react/save/use-autosave.js'
import type { SaveApi, SaveEngine } from '../../src/react/save/use-autosave.js'
import { ID, ManualClock, el, fakeApi as fakeEditor } from './save-support.js'
import { engineDarkFilter } from '../../scripts/gen-dark-filter.js'

function fakeApi(): { api: Parameters<typeof applyLook>[0]; calls: unknown[] } {
  const calls: unknown[] = []
  return {
    api: { updateScene: ((scene: unknown) => void calls.push(scene)) as never },
    calls,
  }
}

afterEach(() => look.reset())

describe('the dark filter of a preview', () => {
  test('is the one the pinned editor puts on its canvas in the dark scheme', () => {
    expect(DARK_FILTER).toBe(engineDarkFilter())
  })
})

describe('applyLook', () => {
  test('clean: no roughness, the normal font, the palette stroke and the default page shown as the surface', () => {
    const { api, calls } = fakeApi()
    applyLook(api, 'clean')
    expect(calls).toEqual([
      {
        appState: {
          currentItemRoughness: 0,
          currentItemFontFamily: LOOKS.clean.fontFamily,
          currentItemStrokeColor: BP.black,
          viewBackgroundColor: 'transparent',
        },
      },
    ])
  })

  test('hand-drawn: roughness 1 and the hand-drawn font', () => {
    const { api, calls } = fakeApi()
    applyLook(api, 'hand-drawn')
    expect(calls).toEqual([
      {
        appState: {
          currentItemRoughness: 1,
          currentItemFontFamily: LOOKS['hand-drawn'].fontFamily,
          currentItemStrokeColor: BP.black,
          viewBackgroundColor: 'transparent',
        },
      },
    ])
  })

  test("scope 'shape': only the roughness and the font, so the user's colours stay", () => {
    const { api, calls } = fakeApi()
    applyLook(api, 'hand-drawn', 'shape')
    expect(calls).toEqual([
      {
        appState: {
          currentItemRoughness: 1,
          currentItemFontFamily: LOOKS['hand-drawn'].fontFamily,
        },
      },
    ])
  })

  test('touches no element: only appState is passed', () => {
    const { api, calls } = fakeApi()
    applyLook(api, 'hand-drawn')
    expect(Object.keys(calls[0] as object)).toEqual(['appState'])
  })
})

describe('storesLook', () => {
  test('a new file has no look of its own', () => {
    expect(storesLook(undefined)).toBe(false)
    expect(storesLook({ elements: [], appState: {} })).toBe(false)
  })

  test('a deferred file is not seen, so the palette never overwrites it', () => {
    expect(storesLook(() => ({ elements: [] }))).toBe(true)
    expect(storesLook(Promise.resolve({ elements: [] }))).toBe(true)
  })

  test("a saved file's appState is its own look, page colour or not", () => {
    expect(storesLook({ elements: [], appState: { viewBackgroundColor: '#e7f5ff' } })).toBe(true)
  })
})

describe('look', () => {
  test('starts clean and stores a change', () => {
    expect(look.get()).toBe('clean')
    look.set('hand-drawn')
    expect(look.get()).toBe('hand-drawn')
  })
})

describe('drawPalette', () => {
  test("is BP's light side: ink stroke, no fill, white page, five series", () => {
    const palette = drawPalette()
    expect(palette.stroke).toBe(BP.black)
    expect(palette.fill).toBe('transparent')
    expect(palette.background).toBe(BP.white)
    expect(palette.series).toEqual([
      p(BP.blue).light,
      p(BP.orange).light,
      p(BP.red).light,
      p(BP.turquoise).light,
      p(BP.green).light,
    ])
    expect(new Set(palette.series).size).toBe(5)
  })
})

describe('editor-theme.css', () => {
  const css = readFileSync(join(import.meta.dir, '../../src/react/theme/editor-theme.css'), 'utf8')
  const declarations = css.replace(/\/\*[\s\S]*?\*\//g, '')

  test('has no colour literal and no dark block', () => {
    expect(declarations).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(declarations).not.toMatch(/\b(?:rgb|hsl|oklch)a?\(/)
    expect(css).not.toContain('theme--dark')
  })

  test('maps the editor to basalt variables only', () => {
    const values = [...declarations.matchAll(/--[\w-]+:\s*([^;]+);/g)].map((m) => m[1]!)
    expect(values.length).toBeGreaterThan(20)
    for (const value of values) expect(value).toMatch(/var\(--(?:basalt|color)-/)
  })
})

describe('the default page', () => {
  test('is white in any letter case, or none; any other colour is a page of its own', () => {
    for (const colour of ['#ffffff', '#FFFFFF', '#FfFfFf', undefined, null]) {
      expect(isDefaultPage(colour)).toBe(true)
    }
    for (const colour of ['#fff5e6', '#e7f5ff', 'transparent', '#000000', '']) {
      expect(isDefaultPage(colour)).toBe(false)
    }
  })

  test('is handed to the editor transparent; a page of its own as stored', async () => {
    expect(displayPage('#ffffff')).toBe('transparent')
    expect(displayPage('#fff5e6')).toBe('#fff5e6')
    const shown = (colour?: string) =>
      (
        displayData({
          elements: [],
          appState: colour === undefined ? {} : { viewBackgroundColor: colour },
        }) as { appState: { viewBackgroundColor: string } }
      ).appState.viewBackgroundColor
    expect(shown()).toBe('transparent')
    expect(shown('#FFFFFF')).toBe('transparent')
    expect(shown('#fff5e6')).toBe('#fff5e6')
    // a new drawing has no data at all; a deferred source is not read
    expect(displayData<object | undefined>(undefined)).toEqual({
      appState: { viewBackgroundColor: 'transparent' },
    })
    // a deferred source resolves to the mapped data
    const page = (data: unknown) => (data as { appState: { viewBackgroundColor: string } }).appState
    expect(
      page(await displayData(Promise.resolve({ elements: [], appState: {} }))).viewBackgroundColor,
    ).toBe('transparent')
    const deferred = displayData(async () => ({
      elements: [],
      appState: { viewBackgroundColor: '#fff5e6' },
    }))
    expect(page(await (deferred as () => Promise<unknown>)()).viewBackgroundColor).toBe('#fff5e6')
  })

  test('maps back to the page the file stores, and touches no other', () => {
    expect(storedAppState({ viewBackgroundColor: 'transparent', zoom: 1 })).toEqual({
      viewBackgroundColor: BP.white,
      zoom: 1,
    })
    expect(storedAppState({ viewBackgroundColor: 'transparent' }, '#FFFFFF')).toEqual({
      viewBackgroundColor: '#FFFFFF',
    })
    const own = { viewBackgroundColor: '#fff5e6' }
    expect(storedAppState(own)).toBe(own)
    expect(storedPageOf({ appState: { viewBackgroundColor: '#FFFFFF' } })).toBe('#FFFFFF')
    // a file that stores `transparent` or a colour of its own is written back as it was
    expect(storedPageOf({ appState: { viewBackgroundColor: 'transparent' } })).toBe('transparent')
    expect(storedPageOf({ appState: { viewBackgroundColor: '#fff5e6' } })).toBe('#fff5e6')
    expect(storedPageOf({})).toBe(BP.white)
  })

  test('the engine opens it and its save is the file it opened, byte for byte', async () => {
    const { restoreAppState, serializeAsJSON } = await import('@excalidraw/excalidraw')
    for (const stored of ['#ffffff', '#FFFFFF']) {
      const file = serializeAsJSON(
        [],
        { ...restoreAppState({}, null), viewBackgroundColor: stored },
        {},
        'local',
      )
      const opened = displayData(JSON.parse(file) as { appState: object }).appState
      const editor = restoreAppState(opened, null)
      expect(editor.viewBackgroundColor).toBe('transparent')
      const page = storedPageOf(JSON.parse(file) as DrawingFile)
      expect(serializeAsJSON([], storedAppState(editor, page), {}, 'local')).toBe(file)
    }
  })

  test('a save writes the stored page, the rev stays when nothing was edited', async () => {
    const workspace = createMemoryWorkspace()
    const empty: DrawingFile = {
      type: 'excalidraw',
      version: 2,
      elements: [],
      appState: {},
      files: {},
    }
    const first = await workspace.save(ID, empty, null)
    if (!first.ok) throw new Error('seed failed')
    const written: unknown[] = []
    const engine = {
      serializeAsJSON: (elements: readonly object[], appState: object) => {
        written.push(appState)
        return JSON.stringify({ ...empty, elements, appState })
      },
      CaptureUpdateAction: { NEVER: 'NEVER' },
    } as unknown as SaveEngine
    const clock = new ManualClock()
    const saver = createAutosaver({
      workspace,
      id: ID,
      initial: { doc: empty, rev: first.rev },
      clock,
      engine: async () => engine,
    })
    const editor = fakeEditor()
    const seen = { viewBackgroundColor: 'transparent' }
    editor.edit([], seen)
    saver.attach(editor.api as SaveApi)
    await saver.flush()
    expect(written).toEqual([])
    expect((await workspace.read(ID)).rev).toBe(first.rev)

    editor.edit([el('a', { version: 2 })], seen)
    await saver.flush()
    expect(written).toEqual([{ viewBackgroundColor: BP.white }])
    expect(seen.viewBackgroundColor).toBe('transparent')
  })
})

describe('the constants of a look', () => {
  test("are the installed editor's font ids, and the palette's stroke", async () => {
    const { FONT_FAMILY } = await import('@excalidraw/excalidraw')
    expect<number>(LOOKS.clean.fontFamily).toBe(FONT_FAMILY.Nunito)
    expect<number>(LOOKS['hand-drawn'].fontFamily).toBe(FONT_FAMILY.Excalifont)
    expect(CLEAN_STROKE).toBe(BP.black)
    expect(DEFAULT_STYLE.strokeColor).toBe('#1e1e1e')
  })
})

describe('restyleScene', () => {
  const IMMEDIATELY = 'immediately'
  const engine = { CaptureUpdateAction: { IMMEDIATELY } } as never

  const el = (id: string, fields: Record<string, unknown> = {}): DrawingElement => ({
    id,
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 100,
    height: 50,
    strokeColor: '#1e1e1e',
    roughness: 1,
    version: 4,
    versionNonce: 1,
    isDeleted: false,
    ...fields,
  })

  function scene(elements: DrawingElement[]) {
    const calls: { elements: DrawingElement[]; captureUpdate: unknown }[] = []
    let current = elements
    const api = {
      getSceneElementsIncludingDeleted: () => current as never,
      updateScene: ((update: { elements: DrawingElement[]; captureUpdate: unknown }) => {
        calls.push(update)
        current = update.elements
      }) as never,
    }
    return { api, calls, now: () => current }
  }

  test('restyles in one undoable update, with the palette stroke', () => {
    const { api, calls, now } = scene([el('a'), el('b', { roughness: 0, strokeColor: BP.black })])

    expect(restyleScene(api, engine, 'clean')).toBe(1)

    expect(calls).toHaveLength(1)
    expect(calls[0]?.captureUpdate).toBe(IMMEDIATELY)
    expect(now()[0]).toMatchObject({ roughness: 0, strokeColor: BP.black, version: 5 })
    expect(now()[1]).toMatchObject({ version: 4 })
  })

  test('does nothing, and says so, on a drawing that has the look', () => {
    const { api, calls } = scene([el('a', { roughness: 0, strokeColor: BP.black })])
    expect(restyleScene(api, engine, 'clean')).toBe(0)
    expect(calls).toEqual([])
  })

  test('the toast says how many, and its Undo puts the old look back under a higher version', async () => {
    render(<ToastHost />).unmount()
    const { api, now } = scene([el('a'), el('b', { x: 9 })])

    restyleScene(api, engine, 'clean')
    render(<ToastHost />)
    const body = within(document.body)
    expect((await body.findAllByText('Restyled 2 elements')).length).toBeGreaterThan(0)
    await act(async () => {
      fireEvent.click(await body.findByRole('button', { name: /undo/i }))
    })

    expect(now()[0]).toMatchObject({ roughness: 1, strokeColor: '#1e1e1e', version: 6 })
    expect(now()[1]).toMatchObject({ x: 9, roughness: 1, version: 6 })
  })
})
