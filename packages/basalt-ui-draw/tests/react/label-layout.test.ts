import { describe, expect, test } from 'bun:test'
import type { DrawingElement } from '../../src/core/index.js'
import { createLabelLayouts } from '../../src/react/save/label-layout.js'
import { el } from './save-support.js'

const box = (over: Partial<DrawingElement> = {}) =>
  el('box', { x: 100, width: 200, height: 80, ...over })
const label = (over: Partial<DrawingElement> = {}) =>
  el('label', { type: 'text', containerId: 'box', text: 'A', originalText: 'A', ...over })

const remembered = () => {
  const layouts = createLabelLayouts()
  layouts.remember([box(), label({ x: 150.5, width: 90 })])
  return layouts
}

/** The label as the editor lays it out again. */
const relaid = (over: Partial<DrawingElement> = {}) => label({ x: 160, width: 70, ...over })

describe('a stored label layout', () => {
  test('comes back when the editor re-lays the label, along with its moved container', () => {
    const out = remembered().restore([box({ x: 105 }), relaid()])
    expect(out?.[1]).toMatchObject({ x: 155.5, width: 90, version: relaid().version + 1 })
  })

  test('changes nothing where the label only moved with its container', () => {
    expect(remembered().restore([box({ x: 105 }), label({ x: 155.5, width: 90 })])).toBeNull()
  })

  test('yields to a new text or a resized container', () => {
    expect(remembered().restore([box(), relaid({ originalText: 'B', text: 'B' })])).toBeNull()
    expect(remembered().restore([box({ width: 300 }), relaid()])).toBeNull()
  })

  test('is found again when a resize is taken back', () => {
    const layouts = remembered()
    layouts.remember([box({ width: 300 }), label({ x: 200, width: 90 })])
    expect(layouts.restore([box(), relaid()])?.[1]).toMatchObject({ x: 150.5, width: 90 })
  })
})
