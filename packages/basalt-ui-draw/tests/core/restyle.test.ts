import { describe, expect, test } from 'bun:test'
import {
  CLEAN_STROKE,
  LOOKS,
  applyOps,
  restyle,
  restyleElements,
  validateDrawing,
} from '../../src/core/index.js'
import type { DrawingElement, DrawingFile } from '../../src/core/index.js'

const HAND_STROKE = '#1e1e1e'

function shape(id: string, fields: Record<string, unknown> = {}): DrawingElement {
  return {
    id,
    type: 'rectangle',
    x: 100,
    y: 100,
    width: 160,
    height: 80,
    angle: 0,
    strokeColor: HAND_STROKE,
    backgroundColor: 'transparent',
    fillStyle: 'hachure',
    strokeWidth: 1,
    strokeStyle: 'solid',
    roughness: 1,
    opacity: 100,
    groupIds: [],
    frameId: null,
    index: null,
    roundness: { type: 3 },
    seed: 1,
    version: 3,
    versionNonce: 7,
    isDeleted: false,
    boundElements: null,
    updated: 1,
    link: null,
    locked: false,
    ...fields,
  }
}

function text(id: string, fields: Record<string, unknown> = {}): DrawingElement {
  return shape(id, {
    type: 'text',
    width: 60,
    height: 25,
    text: 'Hello',
    originalText: 'Hello',
    fontSize: 20,
    fontFamily: 5,
    lineHeight: 1.25,
    textAlign: 'center',
    verticalAlign: 'middle',
    containerId: null,
    autoResize: true,
    roundness: null,
    ...fields,
  })
}

/** A rough box with a hand-drawn label that is taller than the box, a free text, a coloured arrow and a tombstone. */
function fixture(): DrawingFile {
  return {
    type: 'excalidraw',
    version: 2,
    elements: [
      shape('box', { height: 20, boundElements: [{ id: 'label', type: 'text' }] }),
      text('label', {
        containerId: 'box',
        x: 130,
        y: 100,
        width: 100,
        height: 25,
        text: 'One\nTwo',
      }),
      text('free', { x: 400, y: 50, text: 'A free note', fontFamily: 1 }),
      shape('arrow', {
        type: 'arrow',
        strokeColor: '#e03131',
        points: [
          [0, 0],
          [100, 0],
        ],
      }),
      shape('gone', { isDeleted: true }),
      text('code', { fontFamily: 3, strokeColor: '#2f9e44' }),
    ],
    appState: {},
    files: {},
  }
}

const live = (doc: DrawingFile): DrawingElement[] => doc.elements.filter((el) => !el.isDeleted)
const byId = (doc: DrawingFile, id: string): DrawingElement => {
  const found = doc.elements.find((el) => el.id === id)
  if (found === undefined) throw new Error('no element ' + id)
  return found
}

describe('restyle clean', () => {
  const before = fixture()
  const result = restyle(before, 'clean', { random: () => 0.5, now: () => 9 })
  const { doc } = result

  test('no live element is rough, no text is hand-drawn', () => {
    expect(live(doc).filter((el) => el['roughness'] !== 0)).toEqual([])
    const families = live(doc)
      .filter((el) => el.type === 'text')
      .map((el) => el['fontFamily'])
    expect(families.filter((family) => family === 1 || family === 5)).toEqual([])
    expect(byId(doc, 'label')['fontFamily']).toBe(LOOKS.clean.fontFamily)
    expect(byId(doc, 'code')['fontFamily']).toBe(3)
  })

  test('the editor stroke becomes basalt black, every other colour stays', () => {
    expect(byId(doc, 'box')['strokeColor']).toBe(CLEAN_STROKE)
    expect(byId(doc, 'arrow')['strokeColor']).toBe('#e03131')
    expect(byId(doc, 'code')['strokeColor']).toBe('#2f9e44')
    expect(byId(doc, 'box')['strokeWidth']).toBe(1)
    expect(byId(doc, 'box')['fillStyle']).toBe('hachure')
    expect(byId(doc, 'box')['roundness']).toEqual({ type: 3 })
  })

  test('each touched element rose by one version with a new nonce; the tombstone is left alone', () => {
    expect(result.touched).toEqual(['box', 'label', 'free', 'arrow', 'code'])
    for (const id of result.touched) {
      expect(byId(doc, id).version).toBe(byId(before, id).version + 1)
      expect(byId(doc, id).versionNonce).not.toBe(byId(before, id).versionNonce)
    }
    expect(byId(doc, 'gone')).toBe(byId(before, 'gone'))
  })

  test('a bound text is centred in its container, which grew for it', () => {
    const box = byId(doc, 'box')
    const label = byId(doc, 'label')
    expect(result.grown).toEqual(['box'])
    expect(result.remeasured).toEqual(['label', 'free'])
    expect(box.height).toBeGreaterThanOrEqual(label.height + 10)
    expect(Math.abs(label.x + label.width / 2 - (box.x + box.width / 2))).toBeLessThan(1)
    expect(Math.abs(label.y + label.height / 2 - (box.y + box.height / 2))).toBeLessThan(1)
    expect(box.y).toBe(100)
  })

  test('a free text keeps its top-left corner and is measured again', () => {
    const free = byId(doc, 'free')
    expect([free.x, free.y]).toEqual([400, 50])
    expect(free.width).toBe(132)
  })

  test('the input is not changed, a second run touches nothing', () => {
    expect(before).toEqual(fixture())
    const again = restyle(doc, 'clean')
    expect(again.touched).toEqual([])
    expect(again.remeasured).toEqual([])
    expect(again.grown).toEqual([])
    expect(again.doc).toBe(doc)
  })

  test('the result is a valid drawing', () => {
    expect(validateDrawing(doc)).toEqual(validateDrawing(before))
  })
})

describe('restyle hand-drawn', () => {
  const clean = restyle(fixture(), 'clean').doc
  const result = restyle(clean, 'hand-drawn')

  test('roughness 1 and the hand-drawn font, colours untouched', () => {
    expect(live(result.doc).filter((el) => el['roughness'] !== 1)).toEqual([])
    expect(byId(result.doc, 'label')['fontFamily']).toBe(LOOKS['hand-drawn'].fontFamily)
    expect(byId(result.doc, 'code')['fontFamily']).toBe(3)
    expect(byId(result.doc, 'box')['strokeColor']).toBe(CLEAN_STROKE)
  })

  test('a second run touches nothing', () => {
    expect(restyle(result.doc, 'hand-drawn').touched).toEqual([])
  })
})

describe('restyle on a drawing the operations made', () => {
  test('a bound label keeps its centre', () => {
    const made = applyOps(
      { type: 'excalidraw', version: 2, elements: [], appState: {}, files: {} },
      [
        {
          op: 'add',
          type: 'rectangle',
          id: 'a',
          x: 0,
          y: 0,
          text: 'Api',
          style: { roughness: 1, fontFamily: 5 },
        },
      ],
    )
    if (!made.ok) throw new Error('ops failed')
    const { doc, touched } = restyle(made.doc, 'clean')
    expect(touched).toEqual(['a', made.doc.elements[1]?.id ?? ''])
    const box = byId(doc, 'a')
    const label = doc.elements[1] as DrawingElement
    expect(label.x + label.width / 2).toBeCloseTo(box.x + box.width / 2, 0)
  })
})

describe('restyleElements', () => {
  test('an element it changes nothing on is the same object', () => {
    const clean = restyleElements(
      [text('t', { fontFamily: 6, roughness: 0, strokeColor: CLEAN_STROKE })],
      'clean',
    )
    expect(clean.touched).toEqual([])
    const stay = shape('s', { roughness: 0, strokeColor: CLEAN_STROKE })
    expect(restyleElements([stay], 'clean').elements[0]).toBe(stay)
  })

  test('an upper-case default stroke is the default stroke', () => {
    const [out] = restyleElements([shape('s', { strokeColor: '#1E1E1E' })], 'clean').elements
    expect(out?.['strokeColor']).toBe(CLEAN_STROKE)
  })

  test('a free text with a fixed width keeps its width, and its height is never shrunk', () => {
    const fixed = text('t', {
      width: 573,
      height: 999,
      text: 'a'.repeat(56),
      autoResize: false,
      fontFamily: 6,
    })
    const [out] = restyleElements([fixed], 'hand-drawn').elements
    expect(out?.['width']).toBe(573)
    expect(out?.['fontFamily']).toBe(LOOKS['hand-drawn'].fontFamily)
    expect(out?.['height']).toBe(999)
  })
})
