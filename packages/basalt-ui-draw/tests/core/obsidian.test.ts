import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  importObsidianMarkdown,
  isObsidianExcalidraw,
  validateDrawing,
} from '../../src/core/index.ts'

const FIXTURES = join(import.meta.dir, '../fixtures')
const fixture = (name: string): string => readFileSync(join(FIXTURES, name), 'utf8')
const PLAIN = fixture('plain.excalidraw.md')
const COMPRESSED = fixture('compressed.excalidraw.md')
const BLOCK_OPEN = '```compressed-json\n'

/** Rewrites only the text of the compressed-json block, so the front matter and the sections stay as they are. */
function withBlock(text: string, change: (block: string) => string): string {
  const start = text.indexOf(BLOCK_OPEN) + BLOCK_OPEN.length
  const end = text.indexOf('\n```', start)
  return text.slice(0, start) + change(text.slice(start, end)) + text.slice(end)
}

function importOk(text: string) {
  const result = importObsidianMarkdown(text)
  if (!result.ok) throw new Error(`expected an import, got ${JSON.stringify(result.problems)}`)
  return result
}

describe('isObsidianExcalidraw', () => {
  test('true for a file whose front matter has excalidraw-plugin', () => {
    expect(isObsidianExcalidraw(PLAIN)).toBe(true)
    expect(isObsidianExcalidraw(COMPRESSED)).toBe(true)
  })

  test('false for a note without the key', () => {
    expect(isObsidianExcalidraw('---\ntags: [note]\n---\n# Note\n')).toBe(false)
    expect(isObsidianExcalidraw('# Note\nexcalidraw-plugin: parsed\n')).toBe(false)
  })
})

describe('importObsidianMarkdown', () => {
  test('plain and compressed files import to the same valid drawing', () => {
    const plain = importOk(PLAIN)
    const compressed = importOk(COMPRESSED)

    expect(validateDrawing(plain.doc)).toEqual([])
    expect(compressed.doc).toEqual(plain.doc)
  })

  test('the image and link references come back beside the drawing, not in it', () => {
    const { doc, embeddedFiles, elementLinks, warnings } = importOk(PLAIN)

    expect(embeddedFiles).toEqual({ img1: 'attachments/pic.png' })
    expect(elementLinks).toEqual({ rect1: '[[Notes/Target]]' })
    expect(doc.files).toBeUndefined()
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('pic.png')
  })

  test('pieces joined by single newlines and by CRLF import equally', () => {
    const plain = importOk(PLAIN).doc
    const single = withBlock(COMPRESSED, (block) => block.replace(/\n\n/g, '\n'))
    const crlf = COMPRESSED.replace(/\n/g, '\r\n')
    const crlfPieces = withBlock(COMPRESSED, (block) => block.replace(/\n\n/g, '\r\n\r\n'))

    expect(importOk(single).doc).toEqual(plain)
    expect(importOk(crlf).doc).toEqual(plain)
    expect(importOk(crlfPieces).doc).toEqual(plain)
  })

  test('a text element with empty text takes its Text Elements entry', () => {
    const label = importOk(PLAIN).doc.elements.find((element) => element.id === 'label1')

    expect(label?.['text']).toBe('Hello')
    expect(label?.['originalText']).toBe('Hello')
  })

  test('an entry that spans lines takes all of them up to the line that ends in its id', () => {
    const text = PLAIN.replace('Hello ^label1', 'Hello\nthere ^label1')
    const label = importOk(text).doc.elements.find((element) => element.id === 'label1')

    expect(label?.['text']).toBe('Hello\nthere')
  })

  test('a drawing with an image in files gets no warning for it', () => {
    const text = PLAIN.replace(
      '"elements": [',
      '"files": {"img1": {"mimeType": "image/png", "id": "img1", "dataURL": "data:image/png;base64,AA==", "created": 1}},\n  "elements": [',
    )
    const result = importOk(text)

    expect(result.warnings).toEqual([])
  })
})

describe('importObsidianMarkdown refuses', () => {
  test('a block that is not valid base64', () => {
    const result = importObsidianMarkdown(withBlock(COMPRESSED, () => '!!!! not base64 !!!!'))

    expect(result.ok).toBe(false)
  })

  test('a file without excalidraw-plugin, which is not isObsidianExcalidraw', () => {
    const text = '---\ntags: [note]\n---\n# Note\n'

    expect(isObsidianExcalidraw(text)).toBe(false)
    expect(importObsidianMarkdown(text).ok).toBe(false)
  })

  test('a drawing that fails validateDrawing, with its problems', () => {
    const result = importObsidianMarkdown(PLAIN.replace('"type": "excalidraw"', '"type": "other"'))

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.problems.map((problem) => problem.path)).toContain('type')
  })
})
