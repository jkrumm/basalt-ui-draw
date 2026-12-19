import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { extractText, outlineDrawing, parseDrawing } from '../../src/core/index.ts'
import type { DrawingElement, DrawingFile } from '../../src/core/index.ts'

function load(name: string): DrawingFile {
  const parsed = parseDrawing(readFileSync(join(import.meta.dir, '../fixtures', name), 'utf8'))
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems))
  return parsed.doc
}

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

function doc(...elements: DrawingElement[]): DrawingFile {
  return { type: 'excalidraw', version: 2, elements }
}

const GOLDEN = `drawing: 7 elements, 1 deleted
a1 rectangle "Login" x=100 y=100 w=160 h=80
b1 rectangle "DB" x=400 y=100 w=160 h=80
ar1 arrow "reads" x=260 y=140 w=140 h=0 from=a1 to=b1
n1 text "Note: v2" x=100 y=260 w=120 h=25
`

describe('outlineDrawing', () => {
  test('the flow fixture gives the golden outline', () => {
    expect(outlineDrawing(load('flow.excalidraw'))).toBe(GOLDEN)
  })

  test('the minimal fixture is a header and one line', () => {
    expect(outlineDrawing(load('minimal.excalidraw'))).toBe(
      'drawing: 1 elements\nr1 rectangle x=0 y=0 w=100 h=60\n',
    )
  })

  test('an empty drawing is its header', () => {
    expect(outlineDrawing(doc())).toBe('drawing: 0 elements\n')
  })

  test('a label escapes newlines and quotes', () => {
    const out = outlineDrawing(doc(element('n', { type: 'text', text: 'say "hi"\nthere' })))

    expect(out).toBe('drawing: 1 elements\nn text "say \\"hi\\"\\nthere" x=0 y=0 w=10 h=10\n')
  })

  test('numbers are rounded to integers', () => {
    const out = outlineDrawing(doc(element('a', { x: 1.5, y: -0.4, width: 9.49, height: 10.51 })))

    expect(out).toContain('x=2 y=0 w=9 h=11')
  })

  test('optional parts come in order: from, to, group, frame, file, link, note', () => {
    const out = outlineDrawing(
      doc(
        element('f', { type: 'frame', name: 'Frame' }),
        element('x', {
          type: 'arrow',
          points: [
            [0, 0],
            [1, 1],
          ],
          startBinding: { elementId: 'f' },
          endBinding: { elementId: 'f' },
          groupIds: ['g1', 'g2'],
          frameId: 'f',
          fileId: 'img1',
          link: 'https://example.com',
          customData: { noteId: 'note-7' },
        }),
      ),
    )

    expect(out.split('\n')[2]).toBe(
      'x arrow x=0 y=0 w=10 h=10 from=f to=f group=g1+g2 frame=f file=img1 link=https://example.com note=note-7',
    )
  })

  test('a frame shows its name, so a search hit on a frame name has a line to see', () => {
    const out = outlineDrawing(doc(element('F', { type: 'frame', name: 'Auth' }), element('R')))

    expect(out.split('\n')[1]).toBe('F frame "Auth" x=0 y=0 w=10 h=10')
  })

  test('a deleted element and a deleted label are not shown', () => {
    const out = outlineDrawing(
      doc(
        element('a', { isDeleted: true }),
        element('b'),
        element('t', { type: 'text', text: 'gone', containerId: 'b', isDeleted: true }),
      ),
    )

    expect(out).toBe('drawing: 1 elements, 2 deleted\nb rectangle x=0 y=0 w=10 h=10\n')
  })
})

describe('extractText', () => {
  test('gives text elements and frame names in array order, skipping deleted ones', () => {
    expect(extractText(load('flow.excalidraw'))).toEqual(['Login', 'DB', 'reads', 'Note: v2'])

    const value = doc(
      element('f', { type: 'frame', name: 'Auth' }),
      element('t', { type: 'text', text: 'one' }),
      element('g', { type: 'frame', name: null }),
      element('d', { type: 'text', text: 'dead', isDeleted: true }),
      element('u', { type: 'text', text: 'two' }),
    )

    expect(extractText(value)).toEqual(['Auth', 'one', 'two'])
  })
})
