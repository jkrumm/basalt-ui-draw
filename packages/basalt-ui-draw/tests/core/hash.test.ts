import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseDrawing, sceneHash } from '../../src/core/index.ts'
import type { DrawingFile } from '../../src/core/index.ts'

function load(): DrawingFile {
  const text = readFileSync(join(import.meta.dir, '../fixtures/flow.excalidraw'), 'utf8')
  const parsed = parseDrawing(text)
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems))
  return parsed.doc
}

describe('sceneHash', () => {
  test('is 14 hex characters and stable across calls', () => {
    const doc = load()

    expect(sceneHash(doc)).toMatch(/^[0-9a-f]{14}$/)
    expect(sceneHash(doc)).toBe(sceneHash(doc))
    expect(sceneHash(load())).toBe(sceneHash(doc))
  })

  test('changes when one version changes', () => {
    const doc = load()
    const before = sceneHash(doc)
    doc.elements[0]!.version += 1

    expect(sceneHash(doc)).not.toBe(before)
  })

  test('changes when a versionNonce or a deleted flag changes', () => {
    const nonce = load()
    const deleted = load()
    nonce.elements[0]!.versionNonce += 1
    deleted.elements[0]!.isDeleted = true

    expect(sceneHash(nonce)).not.toBe(sceneHash(load()))
    expect(sceneHash(deleted)).not.toBe(sceneHash(load()))
  })

  test('changes when an element is added', () => {
    const doc = load()
    const before = sceneHash(doc)
    doc.elements.push({ ...doc.elements[0]!, id: 'extra' })

    expect(sceneHash(doc)).not.toBe(before)
  })

  test('changes when a files key is added', () => {
    const doc = load()
    const before = sceneHash(doc)
    doc.files = { img1: { mimeType: 'image/png', id: 'img1', dataURL: 'data:,', created: 1 } }

    expect(sceneHash(doc)).not.toBe(before)
  })

  test('does not change when only appState changes', () => {
    const doc = load()
    const before = sceneHash(doc)
    doc.appState = { ...doc.appState, viewBackgroundColor: '#000000', scrollX: 40 }

    expect(sceneHash(doc)).toBe(before)
  })

  test('a drawing without files hashes like one with an empty files', () => {
    const doc = load()
    const { files: _files, ...rest } = doc

    expect(sceneHash(rest)).toBe(sceneHash(doc))
  })
})
