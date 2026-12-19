import { describe, expect, test } from 'bun:test'
import {
  buildSearchIndex,
  createMemoryWorkspace,
  createSearchIndex,
  refreshSearchIndex,
  searchWorkspace,
} from '../../src/core/index.ts'
import type { DrawingElement, DrawingFile, Workspace } from '../../src/core/index.ts'

const el = (id: string, content: string, isDeleted = false): DrawingElement => ({
  id,
  type: 'text',
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  version: 1,
  versionNonce: 1,
  isDeleted,
  text: content,
})

function drawing(...texts: string[]): DrawingFile {
  return {
    type: 'excalidraw',
    version: 2,
    elements: texts.map((content, index) => el(`e${index}`, content)),
    appState: {},
    files: {},
  }
}

async function fixture(): Promise<Workspace> {
  const ws = createMemoryWorkspace()
  await ws.save('arch/login-flow.excalidraw', drawing('Login', 'Token check'), null)
  await ws.save('notes/ideas.excalidraw', drawing('Database schema', 'Login later'), null)
  await ws.save('notes/todo.excalidraw', drawing(), null)
  return ws
}

const ids = (hits: { id: string }[]): string[] => hits.map((hit) => hit.id)

describe('searchWorkspace over a workspace', () => {
  test('a word inside a text finds its drawing', async () => {
    const hits = await searchWorkspace(await fixture(), 'databas')
    expect(ids(hits)).toEqual(['notes/ideas.excalidraw'])
  })

  test('a name and a text both match; the name boost ranks the name first', async () => {
    const hits = await searchWorkspace(await fixture(), 'login')
    expect(ids(hits)).toEqual(['arch/login-flow.excalidraw', 'notes/ideas.excalidraw'])
    expect(hits[0]?.match).toEqual(['name', 'text'])
    expect(hits[1]?.match).toEqual(['text'])
  })

  test('a name-only match has the start of the text as its snippet', async () => {
    const hits = await searchWorkspace(await fixture(), 'flow')
    expect(hits).toHaveLength(1)
    expect(hits[0]?.match).toEqual(['name'])
    expect(hits[0]?.snippet).toBe('Login Token check')
    expect(hits[0]?.name).toBe('login flow')
  })

  test('an empty folder is the root, so every drawing is searched', async () => {
    const hits = await searchWorkspace(await fixture(), 'login', { folder: '' })
    expect(ids(hits)).toEqual(['arch/login-flow.excalidraw', 'notes/ideas.excalidraw'])
  })

  test('a folder keeps only the drawings inside it', async () => {
    const hits = await searchWorkspace(await fixture(), 'login', { folder: 'notes' })
    expect(ids(hits)).toEqual(['notes/ideas.excalidraw'])
  })

  test('one letter missing is still found by fuzzy search', async () => {
    const hits = await searchWorkspace(await fixture(), 'logn')
    expect(ids(hits).toSorted()).toEqual(['arch/login-flow.excalidraw', 'notes/ideas.excalidraw'])
  })

  test('a word that is nowhere, and a blank query, find nothing', async () => {
    const ws = await fixture()
    expect(await searchWorkspace(ws, 'xyzzy')).toEqual([])
    expect(await searchWorkspace(ws, '   ')).toEqual([])
  })

  test('limit keeps the best hits only', async () => {
    const hits = await searchWorkspace(await fixture(), 'login', { limit: 1 })
    expect(ids(hits)).toEqual(['arch/login-flow.excalidraw'])
  })

  test('the snippet is the text around the matching word', async () => {
    const hits = await searchWorkspace(await fixture(), 'schema')
    expect(hits[0]?.snippet).toContain('Database schema')
  })

  test('a long text is cut to 80 characters around a match late in it', async () => {
    const ws = createMemoryWorkspace()
    const long = `${'filler words '.repeat(15)}needle here ${'more filler '.repeat(10)}`
    await ws.save('notes/long.excalidraw', drawing(long), null)
    const hits = await searchWorkspace(ws, 'needle')
    expect(hits[0]?.snippet).toContain('needle here')
    expect(hits[0]?.snippet.length).toBeLessThanOrEqual(80)
  })

  test('an empty index in a fresh workspace finds nothing', async () => {
    expect(await searchWorkspace(createMemoryWorkspace(), 'anything')).toEqual([])
  })
})

describe('the index', () => {
  test('a deleted element is not searchable', () => {
    const index = createSearchIndex()
    index.add('notes/sketch.excalidraw', {
      type: 'excalidraw',
      version: 2,
      elements: [el('g', 'Ghost', true), el('h', 'Visible')],
      appState: {},
      files: {},
    })
    expect(index.search('ghost')).toEqual([])
    expect(ids(index.search('visible'))).toEqual(['notes/sketch.excalidraw'])
  })

  test('remove takes the drawing out of the index', () => {
    const index = createSearchIndex()
    index.add('notes/ideas.excalidraw', drawing('Database schema'))
    expect(index.size).toBe(1)
    index.remove('notes/ideas.excalidraw')
    expect(index.size).toBe(0)
    expect(index.search('database')).toEqual([])
  })

  test('add with an id already in the index replaces its entry', () => {
    const index = createSearchIndex()
    index.add('notes/ideas.excalidraw', drawing('Database schema'))
    index.add('notes/ideas.excalidraw', drawing('Roadmap'))
    expect(index.size).toBe(1)
    expect(index.search('database')).toEqual([])
    expect(ids(index.search('roadmap'))).toEqual(['notes/ideas.excalidraw'])
  })

  test('buildSearchIndex indexes every drawing at any concurrency', async () => {
    const ws = await fixture()
    for (const concurrency of [0, 1, 8]) {
      const index = await buildSearchIndex(ws, { concurrency })
      expect(index.size).toBe(3)
    }
  })
})

describe('refreshSearchIndex keeps the index in step with the workspace', () => {
  test('a saved change is found by its new word and not by the old one', async () => {
    const ws = await fixture()
    const index = await buildSearchIndex(ws)
    const { rev } = await ws.read('notes/ideas.excalidraw')
    await ws.save('notes/ideas.excalidraw', drawing('Roadmap'), rev)

    await refreshSearchIndex(index, ws, 'notes/ideas.excalidraw')

    expect(ids(index.search('roadmap'))).toEqual(['notes/ideas.excalidraw'])
    expect(index.search('database')).toEqual([])
  })

  test('a trashed drawing leaves the index', async () => {
    const ws = await fixture()
    const index = await buildSearchIndex(ws)
    await ws.trash('notes/ideas.excalidraw')

    await refreshSearchIndex(index, ws, 'notes/ideas.excalidraw')

    expect(index.size).toBe(2)
    expect(index.search('database')).toEqual([])
  })
})
