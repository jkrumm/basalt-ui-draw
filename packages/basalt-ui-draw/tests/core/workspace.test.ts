import { describe, expect, test } from 'bun:test'
import { WorkspaceError, assertDrawingId, revOf, validateDrawingId } from '../../src/core/index.ts'

const VALID = ['a.excalidraw', 'Folder One/b c.excalidraw', 'ü/ß.excalidraw']

const INVALID = [
  '../x.excalidraw',
  '/x.excalidraw',
  'a//b.excalidraw',
  'a\\b.excalidraw',
  '.h/x.excalidraw',
  'a/b.txt',
  '',
  'a/.x.excalidraw',
  `${'s'.repeat(201)}/x.excalidraw`,
  `${'f/'.repeat(244)}ab.excalidraw`,
  'a\u0000b.excalidraw',
]

describe('drawing ids', () => {
  test.each(VALID)('%p is valid', (id) => {
    expect(validateDrawingId(id)).toBeNull()
    expect(() => assertDrawingId(id)).not.toThrow()
  })

  test.each(INVALID)('%p is invalid', (id) => {
    expect(validateDrawingId(id)).toBeString()
    expect(() => assertDrawingId(id)).toThrow(WorkspaceError)
    try {
      assertDrawingId(id)
    } catch (error) {
      expect((error as WorkspaceError).code).toBe('invalid-id')
    }
  })

  test('the long cases sit just past the limits', () => {
    expect(INVALID[9]).toHaveLength(501)
    expect(validateDrawingId(`${'s'.repeat(200)}/x.excalidraw`)).toBeNull()
    expect(validateDrawingId(`${'f/'.repeat(244)}a.excalidraw`)).toBeNull()
  })
})

describe('revOf', () => {
  test('is the lowercase hex SHA-256 of the UTF-8 bytes', async () => {
    expect(await revOf('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(await revOf('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
  })
})
