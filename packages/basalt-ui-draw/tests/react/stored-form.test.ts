import { describe, expect, test } from 'bun:test'
import { serialiseDrawing } from '../../src/core/index.js'
import type { DrawingElement, DrawingFile } from '../../src/core/index.js'
import { keepStoredForm } from '../../src/react/save/stored-form.js'
import { el } from './save-support.js'

const stored: DrawingFile = {
  type: 'excalidraw',
  version: 2,
  source: 'https://example.com/plugin',
  elements: [
    el('a', { boundElements: null }),
    el('gone', { isDeleted: true }),
    el('t', { type: 'text', text: 'Old', originalText: 'Old', rawText: '[[Old]]' }),
  ],
  appState: { theme: 'light', viewBackgroundColor: '#ffffff', currentItemFontSize: 20 },
}

/** The editor's form of the same scene: its own source and page settings, restored fields, no unknown ones. */
function written(...elements: DrawingElement[]): DrawingFile {
  return {
    type: 'excalidraw',
    version: 2,
    source: 'https://editor.example',
    elements,
    appState: { viewBackgroundColor: '#ffffff', gridSize: 20, gridModeEnabled: false },
    files: {},
  }
}

const restored = (id: string, over: Partial<DrawingElement> = {}): DrawingElement =>
  el(id, { boundElements: [], link: null, ...over })

const text = (over: Partial<DrawingElement>): DrawingElement =>
  restored('t', { type: 'text', text: 'Old', originalText: 'Old', ...over })

describe('a save keeps the stored form', () => {
  test('nothing changed: not one byte moves', () => {
    const out = keepStoredForm(stored, written(restored('a'), text({})))
    expect(serialiseDrawing(out)).toBe(serialiseDrawing(stored))
  })

  test('a version raised on load alone is no edit', () => {
    const next = written(
      restored('a', { version: 2, index: 'a0' }),
      text({ version: 2, index: 'a1' }),
    )
    expect(serialiseDrawing(keepStoredForm(stored, next))).toBe(serialiseDrawing(stored))
  })

  test('a raised version is stored where the file has an index', () => {
    const before = { ...stored, elements: [el('a', { index: 'a0' })] }
    const next = written(restored('a', { index: 'a0', version: 3 }))
    expect(keepStoredForm(before, next).elements[0]?.version).toBe(3)
  })

  test('a changed element keeps unknown fields and gains no empty one', () => {
    const next = written(restored('a', { x: 5, version: 2 }), text({ x: 5, version: 2 }))
    const [a, , t] = keepStoredForm(stored, next).elements
    expect(a).toEqual({ ...stored.elements[0]!, x: 5, version: 2 })
    expect(t).toEqual({ ...stored.elements[2]!, x: 5, version: 2 })
  })

  test('rawText follows an edited text', () => {
    const next = written(restored('a'), text({ text: 'New', originalText: 'New', version: 2 }))
    expect(keepStoredForm(stored, next).elements[2]!['rawText']).toBe('New')
  })

  test('a page setting a person changed is stored', () => {
    const next = written(restored('a'), text({}))
    next.appState = { viewBackgroundColor: '#fff3bf', gridSize: 20, gridModeEnabled: true }
    expect(keepStoredForm(stored, next).appState).toEqual({
      ...stored.appState,
      viewBackgroundColor: '#fff3bf',
      gridModeEnabled: true,
    })
  })

  test('an image nobody uses any more leaves the file', () => {
    const image = { id: 'f', mimeType: 'image/png', dataURL: 'data:', created: 1 }
    const before = { ...stored, elements: [el('i', { fileId: 'f' })], files: { f: image } }
    const after = written(el('i', { fileId: 'f', isDeleted: true, version: 2 }))
    expect(keepStoredForm(before, after).files).toEqual({})
  })
})
