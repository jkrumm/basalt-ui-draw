import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { applyOps, parseDrawing, validateDrawing } from '../../src/core/index.ts'
import type { ApplyOptions, DrawingElement, DrawingFile, DrawingOp } from '../../src/core/index.ts'

/** Deterministic options: ids id-1, id-2, ...; a counter for random; a fixed clock. */
let started = 0

/** Each call without a start gets its own run of random numbers, so two calls never share a nonce. */
function options(start = ++started * 1000): ApplyOptions {
  let id = 0
  let step = start
  return {
    ids: () => 'id-' + ++id,
    random: () => (++step * 0.0137) % 1,
    now: () => 1_800_000_000_000,
  }
}

function empty(): DrawingFile {
  return { type: 'excalidraw', version: 2, elements: [], appState: {}, files: {} }
}

function run(doc: DrawingFile, ops: DrawingOp[], opts: ApplyOptions = options()): DrawingFile {
  const result = applyOps(doc, ops, opts)
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  return result.doc
}

function find(doc: DrawingFile, id: string): DrawingElement {
  const element = doc.elements.find((e) => e.id === id)
  if (element === undefined) throw new Error('no element ' + id)
  return element
}

/** A at (100,100), B at (400,100), both 160 x 80, A labelled "Login", joined by AR. */
function flow(): DrawingFile {
  return run(empty(), [
    { op: 'add', type: 'rectangle', id: 'A', x: 100, y: 100, text: 'Login' },
    { op: 'add', type: 'rectangle', id: 'B', x: 400, y: 100 },
    { op: 'connect', from: 'A', to: 'B', id: 'AR' },
  ])
}

describe('add', () => {
  test('add a rectangle with label "Login" at (100,100): a centred bound text, version 1', () => {
    const doc = run(empty(), [
      { op: 'add', type: 'rectangle', id: 'A', x: 100, y: 100, text: 'Login' },
    ])
    const rect = find(doc, 'A')
    expect(rect.version).toBe(1)
    expect(rect.width).toBe(160)
    expect(rect.height).toBe(80)
    const label = doc.elements[1] as DrawingElement
    expect(label.type).toBe('text')
    expect(label['containerId']).toBe('A')
    expect(label.width).toBe(60)
    expect(label.height).toBe(25)
    expect(label.x).toBe(150)
    expect(label.y).toBe(127.5)
    expect(label['text']).toBe('Login')
    expect(rect['boundElements']).toEqual([{ id: label.id, type: 'text' }])
  })

  test('a new element carries the defaults, a seed, a nonce and an index after the last', () => {
    const doc = run(empty(), [{ op: 'add', type: 'ellipse', id: 'E', x: 0, y: 0 }])
    const e = find(doc, 'E')
    expect(e).toMatchObject({
      angle: 0,
      strokeColor: '#1e1e1e',
      backgroundColor: 'transparent',
      fillStyle: 'solid',
      strokeWidth: 2,
      strokeStyle: 'solid',
      roughness: 0,
      opacity: 100,
      groupIds: [],
      frameId: null,
      link: null,
      locked: false,
      isDeleted: false,
      updated: 1_800_000_000_000,
    })
    expect(Number.isInteger(e['seed'])).toBe(true)
    expect(e.versionNonce).toBeGreaterThanOrEqual(1)
    expect(e.versionNonce).toBeLessThanOrEqual(2147483647)
    expect(e['index']).toBe('a0')
  })

  test('a new element sorts after the last index of the drawing, deleted ones included', () => {
    const seeded = run(empty(), [
      { op: 'add', type: 'rectangle', id: 'A', x: 0, y: 0 },
      { op: 'add', type: 'rectangle', id: 'B', x: 200, y: 0 },
    ])
    const indexed: DrawingFile = {
      ...seeded,
      elements: seeded.elements.map((e) => ({
        ...e,
        index: e.id === 'A' ? 'a5' : 'a9',
        isDeleted: e.id === 'B',
      })),
    }
    const doc = run(indexed, [
      { op: 'add', type: 'rectangle', id: 'C', x: 400, y: 0 },
      { op: 'add', type: 'rectangle', id: 'D', x: 600, y: 0 },
    ])
    expect(find(doc, 'C')['index']).toBe('aA')
    expect(find(doc, 'D')['index']).toBe('aB')
  })

  test('the next index steps past a fraction, and carries into a longer integer after z', () => {
    const one = run(empty(), [{ op: 'add', type: 'rectangle', id: 'A', x: 0, y: 0 }])
    const next = (index: string): unknown => {
      const indexed: DrawingFile = {
        ...one,
        elements: one.elements.map((e) => ({ ...e, index })),
      }
      return find(run(indexed, [{ op: 'add', type: 'rectangle', id: 'C', x: 9, y: 0 }]), 'C')[
        'index'
      ]
    }
    expect(next('a0V')).toBe('a1')
    expect(next('a0')).toBe('a1')
    expect(next('aZ')).toBe('aa')
    expect(next('az')).toBe('b00')
  })

  test('a text element is sized from its longest line and line count', () => {
    const doc = run(empty(), [{ op: 'add', type: 'text', id: 'T', x: 10, y: 20, text: 'ab\nabcd' }])
    expect(find(doc, 'T')).toMatchObject({
      width: 48,
      height: 50,
      containerId: null,
      originalText: 'ab\nabcd',
      fontSize: 20,
      fontFamily: 2,
      lineHeight: 1.25,
    })
  })

  test('an arrow and a line get points, an arrowhead only on the arrow; a frame takes its name', () => {
    const doc = run(empty(), [
      { op: 'add', type: 'arrow', id: 'R', x: 0, y: 0, width: 50, height: 20 },
      { op: 'add', type: 'line', id: 'L', x: 0, y: 0 },
      { op: 'add', type: 'frame', id: 'F', x: 0, y: 0, text: 'Auth' },
    ])
    expect(find(doc, 'R')).toMatchObject({
      points: [
        [0, 0],
        [50, 20],
      ],
      endArrowhead: 'arrow',
      startBinding: null,
    })
    expect(find(doc, 'L')).toMatchObject({
      points: [
        [0, 0],
        [160, 0],
      ],
      endArrowhead: null,
    })
    expect(find(doc, 'F')['name']).toBe('Auth')
  })

  test('style overrides the defaults, per call and per operation', () => {
    const doc = run(
      empty(),
      [
        {
          op: 'add',
          type: 'rectangle',
          id: 'A',
          x: 0,
          y: 0,
          text: 'x',
          style: { strokeColor: '#f00' },
        },
        { op: 'add', type: 'rectangle', id: 'B', x: 0, y: 0 },
      ],
      { ...options(), style: { roughness: 2 } },
    )
    expect(find(doc, 'A')).toMatchObject({ strokeColor: '#f00', roughness: 2 })
    expect(find(doc, 'B')).toMatchObject({ strokeColor: '#1e1e1e', roughness: 2 })
    expect(doc.elements[1]).toMatchObject({ strokeColor: '#f00' })
  })

  test('generated ids are 21 characters of A-Za-z0-9_- and regenerated on a clash', () => {
    const doc = run(empty(), [{ op: 'add', type: 'rectangle', x: 0, y: 0 }], { random: () => 0.5 })
    expect(find(doc, doc.elements[0]!.id).id).toMatch(/^[A-Za-z0-9_-]{21}$/)
    const values = ['A', 'A', 'B']
    const clash = run(
      run(empty(), [{ op: 'add', type: 'rectangle', id: 'A', x: 0, y: 0 }]),
      [{ op: 'add', type: 'rectangle', x: 0, y: 0 }],
      { ids: () => values.shift() ?? 'Z' },
    )
    expect(clash.elements.map((e) => e.id)).toEqual(['A', 'B'])
  })
})

describe('style', () => {
  test('a style or options.style that sets structure or a wrong type is refused', () => {
    const bad: Record<string, unknown>[] = [
      { width: 'wide' },
      { boundElements: [{ id: 'nope', type: 'arrow' }] },
      { isDeleted: true },
      { strokeWidth: 'x' },
      { fontSize: 'big' },
      { roundness: 3 },
    ]
    for (const style of bad) {
      expect(applyOps(empty(), [{ op: 'add', type: 'rectangle', x: 0, y: 0, style }]).ok).toBe(
        false,
      )
      expect(applyOps(flow(), [{ op: 'connect', from: 'A', to: 'B', style }]).ok).toBe(false)
      expect(applyOps(empty(), [], { style }).ok).toBe(false)
    }
    const result = applyOps(empty(), [], { style: { width: 1 } })
    expect(result).toEqual({
      ok: false,
      errors: [{ index: -1, message: 'options.style.width cannot be set by a style' }],
    })
  })

  test('a roundness, a link and a locked flag pass through', () => {
    const doc = run(empty(), [
      {
        op: 'add',
        type: 'rectangle',
        id: 'A',
        x: 0,
        y: 0,
        style: { roundness: { type: 3 }, link: 'https://example.com', locked: true },
      },
    ])
    expect(find(doc, 'A')).toMatchObject({
      roundness: { type: 3 },
      link: 'https://example.com',
      locked: true,
    })
  })
})

describe('connect', () => {
  test('connect A (100,100,160,80) to B (400,100,160,80): an arrow cut at both edges, both shapes bumped', () => {
    const before = run(empty(), [
      { op: 'add', type: 'rectangle', id: 'A', x: 100, y: 100 },
      { op: 'add', type: 'rectangle', id: 'B', x: 400, y: 100 },
    ])
    const a0 = find(before, 'A')
    const b0 = find(before, 'B')
    const doc = run(before, [{ op: 'connect', from: 'A', to: 'B', id: 'AR' }])
    const arrow = find(doc, 'AR')
    expect(arrow).toMatchObject({
      type: 'arrow',
      x: 268,
      y: 140,
      width: 124,
      height: 0,
      points: [
        [0, 0],
        [124, 0],
      ],
      version: 1,
      startBinding: { elementId: 'A', focus: 0, gap: 8 },
      endBinding: { elementId: 'B', focus: 0, gap: 8 },
    })
    for (const [id, old] of [
      ['A', a0],
      ['B', b0],
    ] as const) {
      const shape = find(doc, id)
      expect(shape.version).toBe(old.version + 1)
      expect(shape.versionNonce).not.toBe(old.versionNonce)
      expect(shape['boundElements']).toEqual([{ id: 'AR', type: 'arrow' }])
    }
  })

  test('connect two shapes 1 px apart: the arrow still runs from the source side to the target side', () => {
    const doc = run(empty(), [
      { op: 'add', type: 'rectangle', id: 'A', x: 100, y: 100 },
      { op: 'add', type: 'rectangle', id: 'B', x: 261, y: 100 },
      { op: 'connect', from: 'A', to: 'B', id: 'AR' },
    ])
    const arrow = find(doc, 'AR')
    expect(arrow).toMatchObject({ x: 260.25, y: 140, width: 0.5, height: 0 })
    expect(arrow['points']).toEqual([
      [0, 0],
      [0.5, 0],
    ])
    expect(arrow).toMatchObject({
      startBinding: { elementId: 'A', gap: 0.25 },
      endBinding: { elementId: 'B', gap: 0.25 },
    })
  })

  test('connect two overlapping shapes: the arrow runs from the source to the target, not back', () => {
    const doc = run(empty(), [
      { op: 'add', type: 'rectangle', id: 'A', x: 100, y: 100, width: 160, height: 80 },
      { op: 'add', type: 'rectangle', id: 'B', x: 150, y: 100, width: 160, height: 80 },
      { op: 'connect', from: 'A', to: 'B', id: 'AR' },
    ])
    const arrow = find(doc, 'AR')
    expect(arrow).toMatchObject({ x: 192.5, y: 140, width: 25, height: 0 })
    expect(arrow['points']).toEqual([
      [0, 0],
      [25, 0],
    ])
    expect(arrow).toMatchObject({
      startBinding: { elementId: 'A', gap: 0 },
      endBinding: { elementId: 'B', gap: 0 },
    })
  })

  test('a connect label is a text centred on the arrow', () => {
    const doc = run(flow(), [
      { op: 'add', type: 'rectangle', id: 'C', x: 700, y: 100 },
      { op: 'connect', from: 'B', to: 'C', id: 'BC', label: 'ok' },
    ])
    const arrow = find(doc, 'BC')
    const label = find(doc, (arrow['boundElements'] as { id: string }[])[0]!.id)
    expect(label).toMatchObject({ containerId: 'BC', text: 'ok', width: 24, height: 25 })
    expect(label.x).toBe(arrow.x + arrow.width / 2 - 12)
    expect(label.y).toBe(arrow.y - 12.5)
  })

  test('an arrow to a diamond and an ellipse is cut at their outline', () => {
    const doc = run(empty(), [
      { op: 'add', type: 'diamond', id: 'D', x: 0, y: 0, width: 100, height: 100 },
      { op: 'add', type: 'ellipse', id: 'E', x: 300, y: 0, width: 100, height: 100 },
      { op: 'connect', from: 'D', to: 'E', id: 'AR' },
    ])
    expect(find(doc, 'AR')).toMatchObject({ x: 108, y: 50, width: 184, height: 0 })
  })

  test('a connect end that is a text or an arrow is refused', () => {
    const doc = run(flow(), [{ op: 'add', type: 'text', id: 'T', x: 0, y: 0, text: 'n' }])
    for (const end of ['T', 'AR']) {
      const result = applyOps(doc, [{ op: 'connect', from: 'A', to: end }])
      expect(result.ok).toBe(false)
    }
  })
})

describe('move', () => {
  test('move A by dx 50: A and its label move, the arrow is re-cut', () => {
    const doc = run(flow(), [{ op: 'move', ids: ['A'], dx: 50, dy: 0 }])
    const label = doc.elements[1] as DrawingElement
    expect(find(doc, 'A').x).toBe(150)
    expect(label.x).toBe(200)
    const arrow = find(doc, 'AR')
    expect(arrow.x).toBe(318)
    expect(arrow.width).toBe(74)
    expect(arrow['points']).toEqual([
      [0, 0],
      [74, 0],
    ])
    expect(arrow.version).toBe(2)
  })

  test('moving an arrow with both of its shapes moves it rigidly', () => {
    const doc = run(flow(), [{ op: 'move', ids: ['A', 'B', 'AR'], dx: 10, dy: 20 }])
    expect(find(doc, 'AR')).toMatchObject({ x: 278, y: 160, width: 124 })
    expect(find(doc, 'AR').version).toBe(2)
  })

  test('moving a shape over a bound shape: the re-cut arrow runs source to target, not back', () => {
    const doc = run(empty(), [
      { op: 'add', type: 'rectangle', id: 'A', x: 100, y: 100, width: 160, height: 80 },
      { op: 'add', type: 'rectangle', id: 'B', x: 400, y: 100, width: 160, height: 80 },
      { op: 'connect', from: 'A', to: 'B', id: 'AR' },
      { op: 'move', ids: ['A'], dx: 250, dy: 0 },
    ])
    expect(find(doc, 'AR')).toMatchObject({ x: 442.5, y: 140, width: 25, height: 0 })
    expect(find(doc, 'AR')['points']).toEqual([
      [0, 0],
      [25, 0],
    ])
  })

  test('moving a frame moves what it holds', () => {
    const doc = run(empty(), [
      { op: 'add', type: 'frame', id: 'F', x: 0, y: 0 },
      { op: 'add', type: 'rectangle', id: 'R', x: 10, y: 10 },
      { op: 'update', id: 'R', set: { frameId: 'F' } },
      { op: 'move', ids: ['F'], dx: 5, dy: 5 },
    ])
    expect(find(doc, 'R')).toMatchObject({ x: 15, y: 15 })
  })
})

describe('delete', () => {
  test('delete of A tombstones A and its label only; the arrow is unbound and bumped', () => {
    const before = flow()
    const doc = run(before, [{ op: 'delete', id: 'A' }])
    expect(doc.elements.filter((e) => e.isDeleted).map((e) => e.id)).toEqual([
      'A',
      (doc.elements[1] as DrawingElement).id,
    ])
    const arrow = find(doc, 'AR')
    expect(arrow['startBinding']).toBeNull()
    expect(arrow['endBinding']).toEqual({ elementId: 'B', focus: 0, gap: 8 })
    expect(arrow.version).toBe(find(before, 'AR').version + 1)
    expect(find(doc, 'B').isDeleted).toBe(false)
  })

  test('delete of an arrow tombstones it and takes it off its shapes', () => {
    const doc = run(flow(), [{ op: 'delete', id: 'AR' }])
    expect(find(doc, 'AR').isDeleted).toBe(true)
    expect(find(doc, 'A')['boundElements']).toEqual([expect.objectContaining({ type: 'text' })])
    expect(find(doc, 'B')['boundElements']).toEqual([])
  })

  test('the result is a valid file', () => {
    expect(validateDrawing(run(flow(), [{ op: 'delete', id: 'A' }]))).toEqual([])
  })
})

describe('update', () => {
  test('applying the same update twice bumps once', () => {
    const base = run(empty(), [{ op: 'add', type: 'rectangle', id: 'A', x: 0, y: 0 }])
    const update: DrawingOp = { op: 'update', id: 'A', set: { x: 5, strokeColor: '#f00' } }
    const once = applyOps(base, [update], options())
    if (!once.ok) throw new Error('once')
    const twice = applyOps(once.doc, [update], options())
    if (!twice.ok) throw new Error('twice')
    expect(find(once.doc, 'A').version).toBe(2)
    expect(find(twice.doc, 'A').version).toBe(2)
    expect(find(twice.doc, 'A').versionNonce).toBe(find(once.doc, 'A').versionNonce)
    expect(twice.changed).toEqual([])
    expect(once.changed).toEqual(['A'])
  })

  test('a value of the wrong type or a dangling reference is refused', () => {
    const base = flow()
    const bad: Record<string, unknown>[] = [
      { width: 'wide' },
      { isDeleted: 'no' },
      { frameId: 'nope' },
      { boundElements: [{ id: 'nope', type: 'arrow' }] },
      { startBinding: { elementId: 'nope' } },
      { points: [[0, 0]] },
    ]
    for (const set of bad) {
      expect(applyOps(base, [{ op: 'update', id: 'A', set }]).ok).toBe(false)
    }
    expect(applyOps(base, [{ op: 'update', id: 'A', set: { frameId: null, width: 200 } }]).ok).toBe(
      true,
    )
  })

  test('a new box keeps the label centred and re-cuts the arrow bound to it', () => {
    const doc = run(flow(), [{ op: 'update', id: 'A', set: { x: 150 } }])
    expect((doc.elements[1] as DrawingElement).x).toBe(200)
    expect(find(doc, 'AR')).toMatchObject({ x: 318, width: 74 })
  })

  test('an update that re-sends the current box bumps nothing, not even a bound arrow', () => {
    const off = flow()
    find(off, 'AR').x = 270 // an arrow saved by the canvas, a little off the computed edge
    const result = applyOps(
      off,
      [{ op: 'update', id: 'A', set: { x: 100, width: 160 } }],
      options(),
    )
    expect(result.ok && result.changed).toEqual([])
  })

  test('re-sending the text a label has changes nothing, whatever size the canvas measured', () => {
    const doc = flow()
    const label = doc.elements[1] as DrawingElement
    label.width = 61.5
    const result = applyOps(
      doc,
      [
        { op: 'label', id: 'A', text: 'Login' },
        { op: 'update', id: label.id, set: { text: 'Login' } },
      ],
      options(),
    )
    expect(result.ok && result.changed).toEqual([])
  })

  test('a reference to an element an earlier operation deleted is refused', () => {
    const result = applyOps(flow(), [
      { op: 'delete', id: 'B' },
      { op: 'update', id: 'AR', set: { endBinding: { elementId: 'B', focus: 0, gap: 8 } } },
    ])
    expect(result.ok).toBe(false)
    expect(!result.ok && result.errors[0]?.index).toBe(1)
  })

  test('a reference to a label an earlier delete cascaded to is refused', () => {
    const doc = flow()
    const label = doc.elements[1] as DrawingElement
    const result = applyOps(doc, [
      { op: 'delete', id: 'A' },
      { op: 'update', id: 'B', set: { boundElements: [{ id: label.id, type: 'text' }] } },
    ])
    expect(!result.ok && result.errors[0]?.index).toBe(1)
  })

  test('a result that validateDrawing would refuse is never returned', () => {
    // No per-field rule sees an id generator that returns the empty string; the last gate does.
    const result = applyOps(empty(), [{ op: 'add', type: 'rectangle', x: 0, y: 0 }], {
      ...options(),
      ids: () => '',
    })
    expect(result.ok).toBe(false)
    expect(!result.ok && result.errors[0]?.index).toBe(-1)
  })

  test('a style may ask for an arrow without a head', () => {
    const doc = run(empty(), [
      { op: 'add', type: 'arrow', id: 'R', x: 0, y: 0, style: { endArrowhead: null } },
    ])
    expect(find(doc, 'R')['endArrowhead']).toBeNull()
  })

  test('a fault already in the input is not blamed on the operations', () => {
    const doc = flow()
    find(doc, 'B').width = 'wide' as unknown as number
    expect(
      applyOps(doc, [{ op: 'update', id: 'A', set: { strokeColor: '#f00' } }], options()).ok,
    ).toBe(true)
  })

  test('it cannot set id, type, version or versionNonce', () => {
    const base = run(empty(), [{ op: 'add', type: 'rectangle', id: 'A', x: 0, y: 0 }])
    for (const key of ['id', 'type', 'version', 'versionNonce']) {
      expect(applyOps(base, [{ op: 'update', id: 'A', set: { [key]: 9 } }]).ok).toBe(false)
    }
  })

  test('new text of a bound text keeps originalText, size and place in step', () => {
    const doc = run(flow(), [
      { op: 'update', id: (flow().elements[1] as DrawingElement).id, set: { text: 'Sign in' } },
    ])
    const label = doc.elements[1] as DrawingElement
    expect(label).toMatchObject({ text: 'Sign in', originalText: 'Sign in', width: 84, x: 138 })
  })
})

describe('label', () => {
  test('it adds, replaces and removes a bound text', () => {
    let doc = run(empty(), [{ op: 'add', type: 'rectangle', id: 'A', x: 100, y: 100 }])
    doc = run(doc, [{ op: 'label', id: 'A', text: 'One' }])
    expect(doc.elements).toHaveLength(2)
    doc = run(doc, [{ op: 'label', id: 'A', text: 'Three' }])
    expect(doc.elements).toHaveLength(2)
    expect(doc.elements[1]).toMatchObject({ text: 'Three', x: 150, width: 60 })
    doc = run(doc, [{ op: 'label', id: 'A', text: '' }])
    expect(doc.elements[1]!.isDeleted).toBe(true)
    expect(find(doc, 'A')['boundElements']).toEqual([])
  })

  test('the same text again changes nothing', () => {
    const base = run(empty(), [{ op: 'add', type: 'rectangle', id: 'A', x: 0, y: 0, text: 'Hi' }])
    const result = applyOps(base, [{ op: 'label', id: 'A', text: 'Hi' }], options())
    expect(result.ok && result.changed).toEqual([])
  })

  test('a text cannot carry a label', () => {
    const base = run(empty(), [{ op: 'add', type: 'text', id: 'T', x: 0, y: 0, text: 'n' }])
    expect(applyOps(base, [{ op: 'label', id: 'T', text: 'x' }]).ok).toBe(false)
  })
})

describe('group', () => {
  test('it appends the group id to each element and its label', () => {
    const doc = run(flow(), [
      { op: 'group', ids: ['A', 'B'], groupId: 'G' },
      { op: 'group', ids: ['A'], groupId: 'H' },
    ])
    expect(find(doc, 'A')['groupIds']).toEqual(['G', 'H'])
    expect(find(doc, 'B')['groupIds']).toEqual(['G'])
    expect((doc.elements[1] as DrawingElement)['groupIds']).toEqual(['G', 'H'])
  })

  test('a generated group id is a fresh id', () => {
    const doc = run(flow(), [{ op: 'group', ids: ['A', 'B'] }])
    expect(find(doc, 'A')['groupIds']).toEqual(find(doc, 'B')['groupIds'])
    expect((find(doc, 'A')['groupIds'] as string[]).length).toBe(1)
  })
})

describe('applyOps', () => {
  test('an unknown id returns ok: false and the input is deep-equal to a copy taken before', () => {
    const doc = flow()
    const copy = JSON.parse(JSON.stringify(doc)) as DrawingFile
    const result = applyOps(doc, [
      { op: 'move', ids: ['A'], dx: 1, dy: 1 },
      { op: 'delete', id: 'nope' },
    ])
    expect(result).toEqual({
      ok: false,
      errors: [{ index: 1, message: 'id: no element has the id "nope"', missing: true }],
    })
    expect(doc).toEqual(copy)
  })

  test('a successful call leaves the input untouched too', () => {
    const doc = flow()
    const copy = JSON.parse(JSON.stringify(doc)) as DrawingFile
    run(doc, [
      { op: 'move', ids: ['A'], dx: 1, dy: 1 },
      { op: 'delete', id: 'B' },
    ])
    expect(doc).toEqual(copy)
  })

  test('all faults are listed with their index, and one bad operation applies none', () => {
    const doc = empty()
    const result = applyOps(doc, [
      { op: 'add', type: 'rectangle', id: 'A', x: 0, y: 0 },
      { op: 'add', type: 'rectangle', id: 'A', x: 0, y: 0 },
      { op: 'add', type: 'blob' as 'text', x: 0, y: 0 },
      { op: 'resize' } as unknown as DrawingOp,
      { op: 'group', ids: [] },
    ])
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.map((e) => e.index)).toEqual([1, 2, 3, 4])
    expect(result.errors[0]!.message).toContain('already used')
    expect(doc.elements).toEqual([])
  })

  test('an operation may use an element an earlier one adds, and not one it deleted', () => {
    expect(
      applyOps(empty(), [
        { op: 'add', type: 'rectangle', id: 'A', x: 0, y: 0 },
        { op: 'delete', id: 'A' },
        { op: 'label', id: 'A', text: 'x' },
      ]).ok,
    ).toBe(false)
  })

  test('changed lists every element added, changed or tombstoned once, in order', () => {
    const result = applyOps(flow(), [{ op: 'move', ids: ['A'], dx: 5, dy: 0 }], options())
    if (!result.ok) throw new Error('move')
    expect(result.changed).toEqual(['A', result.doc.elements[1]!.id, 'AR'])
  })

  test('every touched element gets a new nonce in 1 to 2147483647 and the clock', () => {
    const before = flow()
    const result = applyOps(before, [{ op: 'move', ids: ['A'], dx: 5, dy: 0 }], options())
    if (!result.ok) throw new Error('move')
    for (const id of result.changed) {
      const now = find(result.doc, id)
      const old = find(before, id)
      expect(now.version).toBe(old.version + 1)
      expect(now.versionNonce).not.toBe(old.versionNonce)
      expect(now['updated']).toBe(1_800_000_000_000)
    }
  })

  test('the same options give the same result', () => {
    const ops: DrawingOp[] = [{ op: 'add', type: 'rectangle', x: 1, y: 2, text: 'a' }]
    expect(run(empty(), ops, options(0))).toEqual(run(empty(), ops, options(0)))
  })

  test('the fixture round-trips through operations as a valid file', () => {
    const text = readFileSync(join(import.meta.dir, '../fixtures/flow.excalidraw'), 'utf8')
    const parsed = parseDrawing(text)
    if (!parsed.ok) throw new Error('fixture')
    const doc = run(parsed.doc, [
      { op: 'move', ids: ['a1'], dx: 50, dy: 0 },
      { op: 'label', id: 'ar1', text: 'sends' },
      { op: 'delete', id: 'n1' },
    ])
    expect(validateDrawing(doc)).toEqual([])
    expect(find(doc, 'ar1').x).toBe(318)
    expect(find(doc, 'a1').version).toBe(3)
  })
})

const boxOf = (e: DrawingElement) => ({ x: e.x, y: e.y, width: e.width, height: e.height })

/** flow() with its arrow given an orthogonal route over the two shapes, labelled "yes". */
function routed(): DrawingFile {
  return run(flow(), [
    { op: 'label', id: 'AR', text: 'yes' },
    {
      op: 'update',
      id: 'AR',
      set: {
        points: [
          [0, 0],
          [0, -90],
          [260, -90],
          [260, 0],
        ],
      },
    },
  ])
}

describe('what keeps together', () => {
  test('a move of both shapes moves a bent arrow and its label by the same step', () => {
    const before = routed()

    const doc = run(before, [{ op: 'move', ids: ['A', 'B'], dx: 30, dy: 20 }])

    for (const element of before.elements) {
      const moved = find(doc, element.id)
      expect(boxOf(moved)).toEqual({ ...boxOf(element), x: element.x + 30, y: element.y + 20 })
      expect(moved['points']).toEqual(element['points'])
    }
  })

  test('a move of the one shape an arrow is bound to at both ends takes the arrow along', () => {
    const before = run(routed(), [
      {
        op: 'update',
        id: 'AR',
        set: { endBinding: { elementId: 'A', focus: 0, gap: 8 } },
      },
    ])

    const doc = run(before, [{ op: 'move', ids: ['A'], dx: 10, dy: 0 }])

    expect(find(doc, 'AR').x).toBe(find(before, 'AR').x + 10)
    expect(find(doc, 'AR')['points']).toEqual(find(before, 'AR')['points'])
  })

  test('a move of one end keeps the other fields of a binding', () => {
    const before = run(flow(), [
      {
        op: 'update',
        id: 'AR',
        set: { startBinding: { elementId: 'A', focus: 0, gap: 8, fixedPoint: [1, 0.5] } },
      },
    ])

    const doc = run(before, [{ op: 'move', ids: ['A'], dx: -20, dy: 0 }])

    expect(find(doc, 'AR')['startBinding']).toMatchObject({ elementId: 'A', fixedPoint: [1, 0.5] })
  })

  test('new points of a bound arrow are kept as given, with their width, height and label', () => {
    const doc = routed()
    const arrow = find(doc, 'AR')

    expect(arrow['points']).toEqual([
      [0, 0],
      [0, -90],
      [260, -90],
      [260, 0],
    ])
    expect(boxOf(arrow)).toEqual({ ...boxOf(find(flow(), 'AR')), width: 260, height: 90 })
    const label = doc.elements.find((e) => e['containerId'] === 'AR') as DrawingElement
    expect(label.y + label.height / 2).toBe(arrow.y - 45)
  })

  test('width or height without points is refused on an arrow and a line', () => {
    const doc = run(flow(), [{ op: 'add', type: 'line', id: 'L', x: 0, y: 0 }])

    for (const [id, set] of [
      ['AR', { width: 40 }],
      ['L', { height: 40 }],
    ] as const) {
      const result = applyOps(doc, [{ op: 'update', id, set }], options())
      expect(result.ok ? [] : result.errors.map((e) => e.message)).toEqual([
        expect.stringContaining('draws nothing: set points'),
      ])
    }
  })

  test('a label is in the frame and the groups of its shape', () => {
    const doc = run(empty(), [
      { op: 'add', type: 'frame', id: 'F', x: 0, y: 0, width: 400, height: 300 },
      { op: 'add', type: 'rectangle', id: 'A', x: 20, y: 20 },
      { op: 'update', id: 'A', set: { frameId: 'F' } },
      { op: 'group', ids: ['A'], groupId: 'g' },
      { op: 'label', id: 'A', text: 'in' },
    ])

    expect(doc.elements.at(-1)).toMatchObject({ frameId: 'F', groupIds: ['g'] })
  })

  test('an element leaves a frame it ends wholly outside of, with its label', () => {
    const before = run(empty(), [
      { op: 'add', type: 'frame', id: 'F', x: 0, y: 0, width: 600, height: 300 },
      { op: 'add', type: 'rectangle', id: 'A', x: 20, y: 20 },
      { op: 'add', type: 'rectangle', id: 'B', x: 400, y: 20 },
      { op: 'update', id: 'A', set: { frameId: 'F' } },
      { op: 'update', id: 'B', set: { frameId: 'F' } },
      { op: 'label', id: 'A', text: 'a' },
      { op: 'label', id: 'B', text: 'b' },
    ])
    const framesOf = (doc: DrawingFile) =>
      doc.elements.filter((e) => e.id !== 'F').map((e) => e['frameId'])

    // half out stays; A and its label go when wholly out
    expect(framesOf(run(before, [{ op: 'move', ids: ['A'], dx: -100, dy: 0 }]))).toEqual([
      'F',
      'F',
      'F',
      'F',
    ])
    expect(framesOf(run(before, [{ op: 'move', ids: ['A'], dx: 0, dy: 400 }]))).toEqual([
      null,
      'F',
      null,
      'F',
    ])
    // a frame made smaller loses what no longer is in it
    expect(framesOf(run(before, [{ op: 'update', id: 'F', set: { width: 300 } }]))).toEqual([
      'F',
      null,
      'F',
      null,
    ])
  })

  test('a frame set by an update reaches the label, and holds nothing wholly outside it', () => {
    const before = run(empty(), [
      { op: 'add', type: 'frame', id: 'F', x: 0, y: 0, width: 300, height: 300 },
      { op: 'add', type: 'rectangle', id: 'A', x: 20, y: 20, text: 'a' },
      { op: 'add', type: 'rectangle', id: 'B', x: 500, y: 500, text: 'b' },
    ])

    const doc = run(before, [
      { op: 'update', id: 'A', set: { frameId: 'F' } },
      { op: 'update', id: 'B', set: { frameId: 'F' } },
    ])

    const framesOf = doc.elements.filter((e) => e.id !== 'F').map((e) => e['frameId'])
    expect(framesOf).toEqual(['F', 'F', null, null])
  })

  test('the label operation keeps a width the user chose', () => {
    const doc = run(flow(), [{ op: 'add', type: 'rectangle', id: 'C', x: 0, y: 300, text: 'x' }])
    const label = doc.elements.at(-1) as DrawingElement
    const fixed = run(doc, [{ op: 'update', id: label.id, set: { autoResize: false, width: 60 } }])

    const after = find(run(fixed, [{ op: 'label', id: 'C', text: 'one two three' }]), label.id)

    expect(after.width).toBe(60)
    expect(after['text']).toBe('one\ntwo\nthree')
    expect(after['originalText']).toBe('one two three')
  })

  test('a wide East Asian character counts 1 em, any other as before', () => {
    const widthOf = (text: string) =>
      run(empty(), [{ op: 'add', type: 'text', id: 'T', x: 0, y: 0, text }]).elements[0]?.width

    expect(widthOf('漢字かな')).toBe(80)
    expect(widthOf('a漢')).toBe(32)
    expect(widthOf('𠀋')).toBe(20)
    expect(widthOf('éα🙂')).toBe(48)
  })
})

describe('update of a text', () => {
  test('text and originalText are refused on anything but a text, naming the way to label it', () => {
    const doc = run(flow(), [{ op: 'add', type: 'frame', id: 'F', x: 0, y: 300 }])

    for (const [id, way] of [
      ['B', 'the label operation'],
      ['AR', 'the label operation'],
      ['F', 'set.name'],
    ] as const) {
      for (const key of ['text', 'originalText']) {
        const result = applyOps(doc, [{ op: 'update', id, set: { [key]: 'Hi' } }])

        expect(result).toEqual({
          ok: false,
          errors: [{ index: 0, message: expect.stringContaining(way) }],
        })
      }
    }
  })

  test('a text of a chosen width keeps it, breaks its lines there and never shrinks', () => {
    const doc = run(empty(), [
      { op: 'add', type: 'text', id: 'T', x: 0, y: 0, width: 120, height: 200, text: 'one' },
      { op: 'update', id: 'T', set: { autoResize: false } },
    ])

    // 20 px font: a character is 12 px, so ten fit in the width.
    const set = run(doc, [
      { op: 'update', id: 'T', set: { text: 'alpha beta gamma\nabcdefghijklm' } },
    ])
    const text = find(set, 'T')

    expect(text['text']).toBe('alpha beta\ngamma\nabcdefghij\nklm')
    expect(text['originalText']).toBe('alpha beta gamma\nabcdefghijklm')
    expect(text.width).toBe(120)
    expect(text.height).toBe(200)

    const grown = run(set, [{ op: 'update', id: 'T', set: { text: 'a\n'.repeat(9) + 'a' } }])
    expect(find(grown, 'T').height).toBe(250)
    expect(find(grown, 'T').width).toBe(120)
  })
})

describe('a patch is judged by its end', () => {
  const framed: DrawingOp[] = [
    { op: 'add', type: 'frame', id: 'F', x: 0, y: 0, width: 400, height: 300 },
    { op: 'add', type: 'rectangle', id: 'A', x: 20, y: 20, text: 'a' },
    { op: 'update', id: 'A', set: { frameId: 'F' } },
  ]
  const framesOf = (doc: DrawingFile) =>
    doc.elements.filter((e) => e.id !== 'F').map((e) => e['frameId'])

  test.each<[string, DrawingOp[]]>([
    [
      'the child moved down, then the frame grown',
      [
        { op: 'move', ids: ['A'], dx: 0, dy: 500 },
        { op: 'update', id: 'F', set: { height: 800 } },
      ],
    ],
    [
      'the frame moved by update, then the child',
      [
        { op: 'update', id: 'F', set: { y: 1000 } },
        { op: 'move', ids: ['A'], dx: 0, dy: 1000 },
      ],
    ],
    [
      'the child moved by update, then the frame',
      [
        { op: 'update', id: 'A', set: { y: 1020 } },
        { op: 'update', id: 'F', set: { y: 1000 } },
      ],
    ],
  ])('an element inside its frame at the end keeps it: %s', (_, ops) => {
    expect(framesOf(run(run(empty(), framed), ops))).toEqual(['F', 'F'])
  })

  test.each<[string, string[]]>([
    ['the frame alone', ['F']],
    ['the frame named before the child', ['F', 'A']],
  ])('a child moved out rides along only when the move names it: %s', (_, ids) => {
    const doc = run(run(empty(), framed), [
      { op: 'move', ids: ['A'], dx: 0, dy: 500 },
      { op: 'move', ids, dx: 100, dy: 0 },
    ])
    const named = ids.includes('A')

    expect(boxOf(find(doc, 'A'))).toMatchObject({ x: named ? 120 : 20, y: 520 })
    expect(framesOf(doc)).toEqual([null, null])
  })

  test('a frame moved over a child it was moved away from keeps it', () => {
    const doc = run(run(empty(), framed), [
      { op: 'move', ids: ['A'], dx: 500, dy: 0 },
      { op: 'move', ids: ['F'], dx: 500, dy: 0 },
    ])

    expect(boxOf(find(doc, 'A'))).toMatchObject({ x: 520, y: 20 })
    expect(framesOf(doc)).toEqual(['F', 'F'])
  })

  test.each<[string, Record<string, unknown>]>([
    ['without a width', { autoResize: false }],
    ['with the same width', { autoResize: false, width: 45 }],
  ])('a width pinned %s breaks no line that fits', (_, set) => {
    const doc = run(empty(), [{ op: 'add', type: 'text', id: 'T', x: 0, y: 0, text: 'hello' }])
    // As the editor measures it with the real font: narrower than the core's estimate.
    Object.assign(find(doc, 'T'), { width: 45 })

    const text = find(run(doc, [{ op: 'update', id: 'T', set }]), 'T')

    expect(text['text']).toBe('hello')
    expect(text.height).toBe(find(doc, 'T').height)
  })

  test('a frame set first, then the move into it', () => {
    const before = run(empty(), [
      { op: 'add', type: 'frame', id: 'F', x: 0, y: 0, width: 400, height: 300 },
      { op: 'add', type: 'rectangle', id: 'A', x: 900, y: 900, text: 'a' },
    ])

    const doc = run(before, [
      { op: 'update', id: 'A', set: { frameId: 'F' } },
      { op: 'move', ids: ['A'], dx: -880, dy: -880 },
    ])

    expect(framesOf(doc)).toEqual(['F', 'F'])
  })

  test('a bound label of a chosen width that gets fewer lines is as high as they are, centred', () => {
    const doc = run(empty(), [{ op: 'add', type: 'rectangle', id: 'C', x: 0, y: 0, text: 'x' }])
    const id = (doc.elements.at(-1) as DrawingElement).id
    const long = run(doc, [
      { op: 'update', id, set: { autoResize: false, width: 60 } },
      { op: 'label', id: 'C', text: 'one two three' },
    ])

    const label = find(run(long, [{ op: 'label', id: 'C', text: 'one' }]), id)

    expect(label.height).toBe(25)
    expect(label.y + label.height / 2).toBe(40)
  })

  test('an update of a shape shifts an arrow bound to it at both ends, route and label', () => {
    const loop = run(routed(), [
      { op: 'update', id: 'AR', set: { endBinding: { elementId: 'A', focus: 0, gap: 8 } } },
    ])
    const label = loop.elements.find((e) => e['containerId'] === 'AR') as DrawingElement
    const arrow = find(loop, 'AR')

    const doc = run(loop, [
      { op: 'update', id: 'A', set: { x: find(loop, 'A').x + 30, y: find(loop, 'A').y + 20 } },
      { op: 'update', id: 'A', set: { width: 300 } },
    ])

    expect(boxOf(find(doc, 'AR'))).toEqual({ ...boxOf(arrow), x: arrow.x + 30, y: arrow.y + 20 })
    expect(find(doc, 'AR')['points']).toEqual(arrow['points'])
    expect(boxOf(find(doc, label.id))).toEqual({
      ...boxOf(label),
      x: label.x + 30,
      y: label.y + 20,
    })
  })

  test('text on an element that carries no label names a text element', () => {
    const doc = run(empty(), [{ op: 'add', type: 'line', id: 'L', x: 0, y: 0 }])
    const image = { ...find(doc, 'L'), id: 'I', type: 'image' }

    for (const id of ['L', 'I']) {
      const result = applyOps({ ...doc, elements: [...doc.elements, image] }, [
        { op: 'update', id, set: { text: 'Hi' } },
      ])

      expect(result.ok ? [] : result.errors.map((e) => e.message)).toEqual([
        expect.stringContaining('add a text element'),
      ])
    }
  })

  test.each<[string, Record<string, unknown>, string]>([
    ['a width', { autoResize: false, width: 120 }, 'alpha beta\ngamma'],
    [
      'a width beside the same text',
      { autoResize: false, width: 120, text: 'alpha beta gamma' },
      'alpha beta\ngamma',
    ],
  ])('%s breaks the lines of the text there', (_, set, lines) => {
    const doc = run(empty(), [
      { op: 'add', type: 'text', id: 'T', x: 0, y: 0, text: 'alpha beta gamma' },
    ])

    const text = find(run(doc, [{ op: 'update', id: 'T', set }]), 'T')

    expect(text['text']).toBe(lines)
    expect(text['originalText']).toBe('alpha beta gamma')
  })

  test('a new width or font size breaks the original text again, never the broken one', () => {
    const fixed = run(empty(), [
      { op: 'add', type: 'text', id: 'T', x: 0, y: 0, text: 'alpha beta gamma' },
      { op: 'update', id: 'T', set: { autoResize: false, width: 120 } },
    ])

    const wide = find(run(fixed, [{ op: 'update', id: 'T', set: { width: 400 } }]), 'T')
    const small = find(run(fixed, [{ op: 'update', id: 'T', set: { fontSize: 10 } }]), 'T')
    const resent = run(fixed, [{ op: 'update', id: 'T', set: { text: 'alpha beta\ngamma' } }])

    expect(wide['text']).toBe('alpha beta gamma')
    expect(small['text']).toBe('alpha beta gamma')
    expect(find(resent, 'T')).toEqual(find(fixed, 'T'))
  })

  test('a text without an original keeps its words over two new widths', () => {
    const doc = run(empty(), [
      { op: 'add', type: 'text', id: 'T', x: 0, y: 0, text: 'alpha beta gamma' },
    ])
    const bare = structuredClone(doc)
    for (const element of bare.elements) delete element['originalText']

    const narrow = run(bare, [{ op: 'update', id: 'T', set: { autoResize: false, width: 120 } }])
    const wide = find(run(narrow, [{ op: 'update', id: 'T', set: { width: 400 } }]), 'T')

    expect(wide['text']).toBe('alpha beta gamma')
  })
})
