import { describe, expect, test } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tempFolder } from './run.js'

const ID = 'old.excalidraw'

function element(id: string, fields: Record<string, unknown>): Record<string, unknown> {
  return {
    id,
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 160,
    height: 80,
    angle: 0,
    strokeColor: '#1e1e1e',
    backgroundColor: 'transparent',
    fillStyle: 'solid',
    strokeWidth: 2,
    strokeStyle: 'solid',
    roughness: 1,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: null,
    seed: 1,
    version: 1,
    versionNonce: 1,
    isDeleted: false,
    boundElements: null,
    updated: 1,
    link: null,
    locked: false,
    ...fields,
  }
}

/** A rough box with a hand-drawn label too tall for it, and a free hand-drawn text. */
const OLD = {
  type: 'excalidraw',
  version: 2,
  elements: [
    element('box', { height: 20, boundElements: [{ id: 'label', type: 'text' }] }),
    element('label', {
      type: 'text',
      x: 20,
      y: 0,
      width: 100,
      height: 25,
      text: 'Hello',
      originalText: 'Hello',
      fontSize: 20,
      fontFamily: 5,
      lineHeight: 1.25,
      textAlign: 'center',
      verticalAlign: 'middle',
      containerId: 'box',
      autoResize: true,
    }),
    element('note', {
      type: 'text',
      x: 300,
      y: 40,
      width: 80,
      height: 25,
      text: 'A note',
      originalText: 'A note',
      fontSize: 20,
      fontFamily: 1,
      lineHeight: 1.25,
      textAlign: 'left',
      verticalAlign: 'top',
      containerId: null,
      autoResize: true,
    }),
  ],
  appState: {},
  files: {},
}

const folder = tempFolder()
const path = (): string => join(folder.root, ID)
const seed = (): void => writeFileSync(path(), JSON.stringify(OLD, null, 2) + '\n')

describe('restyle', () => {
  test('--dry-run prints the three counts and leaves the file byte-identical', () => {
    seed()
    const before = readFileSync(path())

    const result = folder.run(['restyle', ID, '--look', 'clean', '--dry-run'])

    expect(result).toEqual({
      exit: 0,
      stdout: 'elements touched: 3\ntexts re-measured: 2\ncontainers grown: 1\n',
      stderr: '',
    })
    expect(readFileSync(path()).equals(before)).toBe(true)
  })

  test('a real run restyles the file and leaves a snapshot of the old one in the history', () => {
    seed()
    const before = readFileSync(path(), 'utf8')

    const result = folder.run(['restyle', ID, '--look', 'clean'])
    const saved = JSON.parse(readFileSync(path(), 'utf8')) as {
      elements: { id: string; roughness: number; fontFamily?: number; version: number }[]
    }

    expect(result.exit).toBe(0)
    expect(result.stdout).toBe('elements touched: 3\ntexts re-measured: 2\ncontainers grown: 1\n')
    expect(saved.elements.map((el) => el.roughness)).toEqual([0, 0, 0])
    expect(saved.elements.map((el) => el.fontFamily)).toEqual([undefined, 6, 6])
    expect(saved.elements.map((el) => el.version)).toEqual([2, 2, 2])
    const history = JSON.parse(folder.run(['history', ID, '--format', 'json']).stdout) as {
      rev: string
    }[]
    expect(history.length).toBeGreaterThanOrEqual(1)
    const first = history.at(-1)?.rev ?? ''
    expect(folder.run(['show', ID, '--rev', first, '--raw']).stdout).toContain('"roughness": 1')
    expect(before).toContain('"roughness": 1')
  })

  test('a second run reports 0 and writes nothing', () => {
    seed()
    folder.run(['restyle', ID, '--look', 'clean'])
    const after = readFileSync(path())

    const again = folder.run(['restyle', ID, '--look', 'clean', '--format', 'json'])

    expect(JSON.parse(again.stdout)).toMatchObject({ touched: 0, remeasured: 0, grown: 0 })
    expect(readFileSync(path()).equals(after)).toBe(true)
  })

  test('--look hand-drawn goes back', () => {
    seed()
    folder.run(['restyle', ID, '--look', 'clean'])
    folder.run(['restyle', ID, '--look', 'hand-drawn'])
    const saved = JSON.parse(readFileSync(path(), 'utf8')) as {
      elements: { roughness: number; fontFamily?: number }[]
    }
    expect(saved.elements.map((el) => el.roughness)).toEqual([1, 1, 1])
    expect(saved.elements.map((el) => el.fontFamily)).toEqual([undefined, 5, 5])
  })

  test('refuses a missing or unknown look, and an unknown drawing', () => {
    seed()
    expect(folder.run(['restyle', ID])).toMatchObject({
      exit: 2,
      stderr: expect.stringContaining('run basalt-ui-draw restyle --help'),
    })
    expect(folder.run(['restyle', ID, '--look', 'neon']).exit).toBe(2)
    expect(folder.run(['restyle', 'nope.excalidraw', '--look', 'clean']).exit).toBe(4)
  })
})
