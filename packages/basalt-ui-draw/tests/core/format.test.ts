import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseDrawing, serialiseDrawing, validateDrawing } from '../../src/core/index.ts'
import type { DrawingElement } from '../../src/core/index.ts'

const FIXTURES = join(import.meta.dir, '../fixtures')

function element(id: string, extra: Record<string, unknown> = {}): DrawingElement {
  return {
    id,
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    version: 1,
    versionNonce: 1,
    isDeleted: false,
    ...extra,
  }
}

function file(elements: unknown[], extra: Record<string, unknown> = {}): unknown {
  return {
    type: 'excalidraw',
    version: 2,
    source: 'test',
    elements,
    appState: {},
    files: {},
    ...extra,
  }
}

function paths(value: unknown): string[] {
  return validateDrawing(value).map((problem) => problem.path)
}

describe('parse and serialise', () => {
  for (const name of ['flow.excalidraw', 'minimal.excalidraw']) {
    test(`${name} round-trips byte-identically`, () => {
      const text = readFileSync(join(FIXTURES, name), 'utf8')
      const parsed = parseDrawing(text)
      if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems))

      expect(serialiseDrawing(parsed.doc)).toBe(text)
      expect(text.endsWith('}\n')).toBe(true)
    })
  }

  test('keeps keys the types do not name', () => {
    const value = file([element('a', { customData: { noteId: 'n' }, somethingNew: [1, 2] })])
    const parsed = parseDrawing(JSON.stringify(value))
    if (!parsed.ok) throw new Error('parse')

    expect(parsed.doc.elements[0]?.['somethingNew']).toEqual([1, 2])
  })

  test('invalid JSON is one problem', () => {
    const parsed = parseDrawing('{ nope')

    expect(parsed.ok).toBe(false)
    if (!parsed.ok) {
      expect(parsed.problems).toHaveLength(1)
      expect(parsed.problems[0]?.path).toBe('')
    }
  })

  test('a problem list comes back with ok false', () => {
    const parsed = parseDrawing(JSON.stringify(file([{ id: 'a' }])))

    expect(parsed.ok).toBe(false)
  })
})

describe('validation', () => {
  test('a minimal valid file has no problem', () => {
    expect(validateDrawing(file([element('a')]))).toEqual([])
    expect(validateDrawing(file([]))).toEqual([])
  })

  test('the value is an object', () => {
    expect(paths([])).toEqual([''])
    expect(paths(null)).toEqual([''])
  })

  test('type is "excalidraw" and the message names the value', () => {
    const problems = validateDrawing(file([], { type: 'excalidraw-lib' }))

    expect(problems.map((p) => p.path)).toEqual(['type'])
    expect(problems[0]?.message).toContain('"excalidraw-lib"')
  })

  test('version is 2 and the message names the value', () => {
    const problems = validateDrawing(file([], { version: 3 }))

    expect(problems.map((p) => p.path)).toEqual(['version'])
    expect(problems[0]?.message).toContain('3')
  })

  test('elements is an array', () => {
    expect(paths(file([], { elements: {} }))).toEqual(['elements'])
  })

  test('appState, files and source have their shapes', () => {
    expect(paths(file([], { appState: [] }))).toEqual(['appState'])
    expect(paths(file([], { files: 'x' }))).toEqual(['files'])
    expect(paths(file([], { source: 1 }))).toEqual(['source'])
  })

  test('an element is an object', () => {
    expect(paths(file(['x']))).toEqual(['elements[0]'])
  })

  test('each of the nine required fields is checked', () => {
    const bad: Record<string, unknown> = {
      id: 5,
      type: '',
      x: '1',
      y: null,
      width: undefined,
      height: 'a',
      version: '1',
      versionNonce: {},
      isDeleted: 0,
    }
    for (const [key, value] of Object.entries(bad)) {
      expect(paths(file([element('a', { [key]: value })]))).toEqual([`elements[0].${key}`])
    }
  })

  test('element types are not restricted to a list', () => {
    expect(validateDrawing(file([element('a', { type: 'embeddable-v9' })]))).toEqual([])
  })

  test('an id is unique', () => {
    expect(paths(file([element('a'), element('a')]))).toEqual(['elements[1].id'])
  })

  test('a text element has a string text', () => {
    expect(paths(file([element('t', { type: 'text' })]))).toEqual(['elements[0].text'])
    expect(validateDrawing(file([element('t', { type: 'text', text: '' })]))).toEqual([])
  })

  test('an arrow or a line has at least two point pairs', () => {
    for (const type of ['arrow', 'line']) {
      expect(paths(file([element('a', { type })]))).toEqual(['elements[0].points'])
      expect(paths(file([element('a', { type, points: [[0, 0]] })]))).toEqual([
        'elements[0].points',
      ])
      expect(paths(file([element('a', { type, points: [[0, 0], [1]] })]))).toEqual([
        'elements[0].points',
      ])
      expect(
        validateDrawing(
          file([
            element('a', {
              type,
              points: [
                [0, 0],
                [1, 1],
              ],
            }),
          ]),
        ),
      ).toEqual([])
    }
  })

  test('containerId must name an element', () => {
    expect(paths(file([element('a', { containerId: 'ghost' })]))).toEqual([
      'elements[0].containerId',
    ])
    expect(validateDrawing(file([element('a', { containerId: null })]))).toEqual([])
  })

  test('frameId must name an element', () => {
    expect(paths(file([element('a', { frameId: 'ghost' })]))).toEqual(['elements[0].frameId'])
    expect(validateDrawing(file([element('f'), element('a', { frameId: 'f' })]))).toEqual([])
  })

  test('boundElements[].id must name an element', () => {
    const bound = [{ id: 'ghost', type: 'text' }]

    expect(paths(file([element('a', { boundElements: bound })]))).toEqual([
      'elements[0].boundElements[0].id',
    ])
  })

  test('startBinding and endBinding elementId must name an element', () => {
    const arrow = (extra: Record<string, unknown>): DrawingElement =>
      element('ar', {
        type: 'arrow',
        points: [
          [0, 0],
          [1, 1],
        ],
        ...extra,
      })
    const binding = { elementId: 'ghost', focus: 0, gap: 1 }

    expect(paths(file([arrow({ startBinding: binding })]))).toEqual([
      'elements[0].startBinding.elementId',
    ])
    expect(paths(file([arrow({ endBinding: binding })]))).toEqual([
      'elements[0].endBinding.elementId',
    ])
    expect(validateDrawing(file([arrow({ startBinding: null, endBinding: null })]))).toEqual([])
  })

  test('a deleted element is kept and still counts as an id', () => {
    const value = file([
      element('a', { isDeleted: true, version: 4 }),
      element('b', { frameId: 'a' }),
    ])

    expect(validateDrawing(value)).toEqual([])
  })
})
