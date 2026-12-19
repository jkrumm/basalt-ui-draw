import '../setup/dom'
import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BP, p } from 'basalt-ui/tokens'
import type { Engine } from '../../src/react/canvas/engine.js'
import { applyLook, look, storesLook } from '../../src/react/theme/look.js'
import { drawPalette } from '../../src/react/theme/palette.js'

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
  test('clean: no roughness, the normal font, the palette stroke and background', () => {
    const { api, calls } = fakeApi()
    applyLook(api, engine, 'clean')
    expect(calls).toEqual([
      {
        appState: {
          currentItemRoughness: 0,
          currentItemFontFamily: FONT_FAMILY.Nunito,
          currentItemStrokeColor: BP.black,
          viewBackgroundColor: BP.white,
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
          viewBackgroundColor: BP.white,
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
