import { describe, expect, test } from 'bun:test'
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createFsWorkspace } from '../../src/node/index.js'
import { HELLO, tempFolder } from './run.js'

const folder = tempFolder()
const fixture = (name: string): string => resolve(import.meta.dir, '../fixtures', name)

describe('show and history', () => {
  test('show prints the outline, never element JSON', () => {
    folder.run(['import', HELLO])

    expect(folder.run(['show', 'hello.excalidraw']).stdout).toBe(
      'drawing: 1 elements\nt1 text "hello" x=10 y=20 w=45 h=25\n',
    )
  })

  test('show --raw prints the file text, also of a file that does not parse', () => {
    const file = join(folder.root, 'a.excalidraw')
    copyFileSync(HELLO, file)
    expect(folder.run(['show', 'a.excalidraw', '--raw']).stdout).toBe(readFileSync(HELLO, 'utf8'))

    writeFileSync(file, '{ broken\n')
    expect(folder.run(['show', 'a.excalidraw'])).toMatchObject({
      exit: 1,
      stderr: 'a.excalidraw does not parse: run basalt-ui-draw show a.excalidraw --raw\n',
    })
    expect(folder.run(['show', 'a.excalidraw', '--raw']).stdout).toBe('{ broken\n')
  })

  test('show of a missing drawing exits 4', () => {
    for (const args of [[], ['--raw']]) {
      expect(folder.run(['show', 'a.excalidraw', ...args])).toMatchObject({
        exit: 4,
        stderr: 'no drawing a.excalidraw: run basalt-ui-draw ls\n',
      })
    }
  })

  test('history lists revisions newest first and show --rev reads one', async () => {
    folder.run(['import', HELLO, 'a.excalidraw'])
    // The CLI has no verb that changes a drawing yet, so the second revision is written through the Workspace.
    const workspace = createFsWorkspace({ root: folder.root })
    const { doc, rev } = await workspace.read('a.excalidraw')
    await workspace.save('a.excalidraw', { ...doc, elements: [] }, rev)
    workspace.close()

    const revisions = JSON.parse(
      folder.run(['history', 'a.excalidraw', '--format', 'json']).stdout,
    ) as { rev: string }[]
    expect(revisions).toHaveLength(2)
    expect(revisions[1]?.rev).toBe(rev)
    expect(folder.run(['history', 'a.excalidraw']).stdout).toStartWith(`${revisions[0]?.rev} `)
    expect(folder.run(['show', 'a.excalidraw', '--rev', rev]).stdout).toContain('t1 text "hello"')
    expect(folder.run(['show', 'a.excalidraw']).stdout).toBe('drawing: 0 elements\n')
    expect(folder.run(['show', 'a.excalidraw', '--rev', 'f'.repeat(64)])).toMatchObject({
      exit: 4,
      stderr: expect.stringContaining('run basalt-ui-draw history a.excalidraw'),
    })
  })
})

describe('a stored revision that does not parse', () => {
  test('points at the history of the drawing', async () => {
    folder.run(['import', HELLO, 'a.excalidraw'])
    const workspace = createFsWorkspace({ root: folder.root })
    const { doc, rev } = await workspace.read('a.excalidraw')
    await workspace.save('a.excalidraw', { ...doc, elements: [] }, rev)
    workspace.close()
    writeFileSync(join(folder.root, '.draw/history/a.excalidraw', `${rev}.excalidraw`), '{')

    expect(folder.run(['show', 'a.excalidraw', '--rev', rev])).toMatchObject({
      exit: 1,
      stderr: `the snapshot ${rev} of a.excalidraw does not parse: run basalt-ui-draw history a.excalidraw\n`,
    })
  })
})

describe('search', () => {
  test('one line per drawing: id, element, snippet', () => {
    folder.run(['import', HELLO])

    expect(folder.run(['search', 'hello']).stdout).toBe('hello.excalidraw t1 hello\n')
    expect(folder.run(['search', 'absent']).stdout).toBe('')
  })

  test('a label is named by its shape, and a match on the name alone has no element', () => {
    folder.run(['import', fixture('flow.excalidraw'), 'billing-overview.excalidraw'])
    const outline = folder.run(['show', 'billing-overview.excalidraw']).stdout
    const labelled = /^(\S+) \S+ "([^"\\ ]+)/m.exec(outline)

    const hit = folder.run(['search', labelled?.[2] ?? '', '--format', 'json']).stdout
    expect(JSON.parse(hit)).toEqual([
      expect.objectContaining({ id: 'billing-overview.excalidraw', element: labelled?.[1] }),
    ])
    expect(folder.run(['search', 'billing']).stdout).toStartWith('billing-overview.excalidraw - ')
  })

  test('--limit bounds the lines and refuses a word', () => {
    folder.run(['import', HELLO, 'a.excalidraw'])
    folder.run(['import', HELLO, 'b.excalidraw'])

    expect(
      folder.run(['search', 'hello', '--limit', '1']).stdout.trimEnd().split('\n'),
    ).toHaveLength(1)
    expect(folder.run(['search', 'hello', '--limit', 'x']).exit).toBe(2)
  })
})

describe('import', () => {
  test('an Obsidian file is saved as .excalidraw under its own name', () => {
    for (const name of ['plain.excalidraw.md', 'compressed.excalidraw.md']) {
      const id = name.replace('.excalidraw.md', '.excalidraw')

      const result = folder.run(['import', fixture(name)])

      expect(result.exit).toBe(0)
      expect(result.stdout).toBe(`imported ${id}\n`)
      expect(JSON.parse(readFileSync(join(folder.root, id), 'utf8'))).toMatchObject({
        type: 'excalidraw',
      })
    }
  })

  test('an existing id, a missing file and an invalid one are refused', () => {
    expect(folder.run(['import', HELLO]).exit).toBe(0)
    expect(folder.run(['import', HELLO]).exit).toBe(1)
    expect(folder.run(['import', join(folder.root, 'none.excalidraw')]).exit).toBe(4)
    expect(folder.run(['import', '-'], { stdin: '{}' }).exit).toBe(2)
    writeFileSync(join(folder.root, 'bad.txt'), '[]')
    expect(folder.run(['import', join(folder.root, 'bad.txt'), 'b.excalidraw']).exit).toBe(1)
  })
})
