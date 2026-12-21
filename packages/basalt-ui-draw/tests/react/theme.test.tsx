import '../setup/dom'
import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BP, p } from 'basalt-ui/tokens'
import type { Engine } from '../../src/react/canvas/engine.js'
import { applyLook, look, storesLook } from '../../src/react/theme/look.js'
import {
  displayData,
  displayPage,
  isDefaultPage,
  storedAppState,
  storedPageOf,
} from '../../src/react/theme/page.js'
import { drawPalette } from '../../src/react/theme/palette.js'
import { createMemoryWorkspace } from '../../src/core/index.js'
import type { DrawingFile } from '../../src/core/index.js'
import { createAutosaver } from '../../src/react/save/use-autosave.js'
import type { SaveApi, SaveEngine } from '../../src/react/save/use-autosave.js'
import { ID, ManualClock, el, fakeApi as fakeEditor } from './save-support.js'

const FONT_FAMILY = { Nunito: 6, Excalifont: 5 } as unknown as Engine['FONT_FAMILY']
const engine = { FONT_FAMILY }

function fakeApi(): { api: Parameters<typeof applyLook>[0]; calls: unknown[] } {
  const calls: unknown[] = []
  return {
    api: { updateScene: ((scene: unknown) => void calls.push(scene)) as never },
    calls,
  }
}

afterEach(() => look.reset())

describe('applyLook', () => {
  test('clean: no roughness, the normal font, the palette stroke and the default page shown as the surface', () => {
    const { api, calls } = fakeApi()
    applyLook(api, engine, 'clean')
    expect(calls).toEqual([
      {
        appState: {
          currentItemRoughness: 0,
          currentItemFontFamily: FONT_FAMILY.Nunito,
          currentItemStrokeColor: BP.black,
          viewBackgroundColor: 'transparent',
        },
      },
    ])
  })

  test('hand-drawn: roughness 1 and the hand-drawn font, ids read from the engine', () => {
    const { api, calls } = fakeApi()
    applyLook(api, engine, 'hand-drawn')
    expect(calls).toEqual([
      {
        appState: {
          currentItemRoughness: 1,
          currentItemFontFamily: FONT_FAMILY.Excalifont,
          currentItemStrokeColor: BP.black,
          viewBackgroundColor: 'transparent',
        },
      },
    ])
  })

  test("scope 'shape': only the roughness and the font, so the user's colours stay", () => {
    const { api, calls } = fakeApi()
    applyLook(api, engine, 'hand-drawn', 'shape')
    expect(calls).toEqual([
      { appState: { currentItemRoughness: 1, currentItemFontFamily: FONT_FAMILY.Excalifont } },
    ])
  })

  test('touches no element: only appState is passed', () => {
    const { api, calls } = fakeApi()
    applyLook(api, engine, 'hand-drawn')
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
    expect(displayData(undefined)).toEqual({ appState: { viewBackgroundColor: 'transparent' } })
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
