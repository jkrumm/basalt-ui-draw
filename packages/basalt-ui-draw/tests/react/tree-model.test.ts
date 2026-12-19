import { describe, expect, test } from 'bun:test'
import { createMemoryWorkspace } from '../../src/core/index.js'
import {
  baseName,
  buildTree,
  displayName,
  folderOf,
  joinId,
  rewritePrefs,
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
