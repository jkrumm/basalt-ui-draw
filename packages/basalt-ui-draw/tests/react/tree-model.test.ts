import { describe, expect, test } from 'bun:test'
import { createMemoryWorkspace } from '../../src/core/index.js'
import {
  baseName,
  buildTree,
  countFolders,
  defaultFolderOf,
  displayName,
  folderOf,
  joinId,
  rewritePrefs,
  startLabel,
  startTooltip,
  uniqueName,
  withExtension,
} from '../../src/react/tree-model.js'
import { doc } from './support.js'

const prefsState = {
  favorites: ['a.excalidraw'],
  hidden: [],
  showHidden: false,
  icons: { 'a.excalidraw': 'star' },
  colors: { 'x/b.excalidraw': 'brand' as const },
  sort: 'manual',
  expanded: ['x'],
}

describe('names', () => {
  test('an id splits into its folder and name', () => {
    expect(folderOf('a/b/c.excalidraw')).toBe('a/b')
    expect(folderOf('c.excalidraw')).toBe('')
    expect(baseName('a/b/c.excalidraw')).toBe('c.excalidraw')
    expect(displayName('a/b/c.excalidraw')).toBe('c')
    expect(joinId('', 'c.excalidraw')).toBe('c.excalidraw')
    expect(joinId('a', 'c.excalidraw')).toBe('a/c.excalidraw')
    expect(withExtension('plan')).toBe('plan.excalidraw')
    expect(withExtension('plan.excalidraw')).toBe('plan.excalidraw')
  })

  test('uniqueName counts up from 2', () => {
    const taken = new Set(['New folder', 'New folder 2'])
    expect(uniqueName('New folder', (name) => taken.has(name))).toBe('New folder 3')
    expect(uniqueName('Other', (name) => taken.has(name))).toBe('Other')
  })
})

describe('buildTree', () => {
  test('folders first, each level by name, with the session folders and the folders a drawing names', async () => {
    const workspace = createMemoryWorkspace()
    for (const id of ['b.excalidraw', 'a.excalidraw', 'x/y/z.excalidraw', 'x/c.excalidraw']) {
      await workspace.save(id, doc(), null)
    }

    const tree = buildTree(await workspace.list(), ['empty', 'x/new'])

    expect(
      tree.map((node) => [node.id, node.kind, node.children?.map((child) => child.id)]),
    ).toEqual([
      ['empty', 'folder', []],
      ['x', 'folder', ['x/new', 'x/y', 'x/c.excalidraw']],
      ['a.excalidraw', 'drawing', undefined],
      ['b.excalidraw', 'drawing', undefined],
    ])
    expect(tree[2]?.name).toBe('a')
  })
})

/** A notes vault: five top folders, the drawings three levels down, and `extra` more drawings. */
async function vault(ids: readonly string[], folders: readonly string[]) {
  const workspace = createMemoryWorkspace()
  for (const folder of folders) await workspace.mkdir(folder)
  for (const id of ids) await workspace.save(id, doc(), null)
  return workspace.list()
}

const TOP = ['inbox', 'journal', 'projects', 'archive', 'a']

describe('with-drawings', () => {
  test('three drawings in a/b/c leave no folder and start at a/b/c', async () => {
    const listing = await vault(
      ['a/b/c/one.excalidraw', 'a/b/c/two.excalidraw', 'a/b/c/three.excalidraw'],
      TOP,
    )

    const rows = buildTree(listing, [], 'with-drawings')

    expect(rows.map((node) => [node.kind, node.name])).toEqual([
      ['drawing', 'one'],
      ['drawing', 'three'],
      ['drawing', 'two'],
    ])
    expect(defaultFolderOf(listing)).toBe('a/b/c')
    // five top folders, a/b and a/b/c: all seven are drawn by `all`, none by with-drawings.
    expect(countFolders(buildTree(listing))).toBe(7)
    expect(countFolders(rows)).toBe(0)
  })

  test('drawings in a/b/c and a/d start at a and keep two folders', async () => {
    const listing = await vault(['a/b/c/one.excalidraw', 'a/d/two.excalidraw'], [...TOP, 'a/empty'])

    const rows = buildTree(listing, [], 'with-drawings')

    expect(defaultFolderOf(listing)).toBe('a')
    expect(rows.map((node) => node.id)).toEqual(['a/b', 'a/d'])
    expect(rows[0]?.children?.map((node) => node.id)).toEqual(['a/b/c'])
  })

  test('a folder made in this session stays, and so do its parents', async () => {
    const listing = await vault(['a/one.excalidraw'], ['x'])

    const rows = buildTree(listing, ['a/new'], 'with-drawings')

    expect(rows.map((node) => node.id)).toEqual(['a/new', 'a/one.excalidraw'])
  })

  test('no drawing starts at the root with no folder but the session ones', async () => {
    const listing = await vault([], ['x', 'y'])

    expect(defaultFolderOf(listing)).toBe('')
    expect(buildTree(listing, [], 'with-drawings')).toEqual([])
    expect(buildTree(listing, ['made'], 'with-drawings').map((node) => node.id)).toEqual(['made'])
  })

  test('all is the default and the same result', async () => {
    const listing = await vault(['a/b/c/one.excalidraw'], TOP)

    expect(buildTree(listing, [], 'all')).toEqual(buildTree(listing))
    expect(buildTree(listing).map((node) => node.id)).toEqual([
      'a',
      'archive',
      'inbox',
      'journal',
      'projects',
    ])
  })

  test('the header names the last two segments', () => {
    expect(startLabel('')).toBe('Drawings')
    expect(startLabel('a')).toBe('a')
    expect(startLabel('a/b/c')).toBe('b / c')
    expect(startTooltip('')).toBeUndefined()
    expect(startTooltip('a/b')).toBeUndefined()
    expect(startTooltip('a/b/c')).toBe('a/b/c')
  })
})

describe('rewritePrefs', () => {
  test('every list and key that names an id follows it', () => {
    const next = rewritePrefs(prefsState, (id) => (id === 'a.excalidraw' ? 'x/a.excalidraw' : id))

    expect(next.favorites).toEqual(['x/a.excalidraw'])
    expect(next.icons).toEqual({ 'x/a.excalidraw': 'star' })
    expect(next.colors).toEqual({ 'x/b.excalidraw': 'brand' })
    expect(next.expanded).toEqual(['x'])
  })

  test('nothing moved is the same state', () => {
    expect(rewritePrefs(prefsState, (id) => id)).toBe(prefsState)
  })

  test('two ids that meet are one', () => {
    const next = rewritePrefs({ ...prefsState, favorites: ['a', 'b'] }, () => 'c')

    expect(next.favorites).toEqual(['c'])
  })
})
