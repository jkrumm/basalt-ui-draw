import { describe, expect, test } from 'bun:test'
import { copyFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { applyCommands } from '../../src/cli/commands/apply.ts'
import { createFsWorkspace } from '../../src/node/index.ts'
import { tempFolder } from './run.js'

const BOXES = resolve(import.meta.dir, 'fixtures/two-boxes.excalidraw')
const MOVE_A = resolve(import.meta.dir, 'fixtures/move-a.json')
const ID = 'two-boxes.excalidraw'

interface Element {
  id: string
  x: number
  version: number
  versionNonce: number
}

const folder = tempFolder()
const text = (): string => readFileSync(join(folder.root, ID), 'utf8')
const elements = (): Element[] => (JSON.parse(text()) as { elements: Element[] }).elements
const element = (id: string): Element | undefined => elements().find((entry) => entry.id === id)
const seed = (): void => copyFileSync(BOXES, join(folder.root, ID))
const patch = (ops: unknown, args: string[] = ['-']) =>
  folder.run(['apply', ID, ...args], { stdin: JSON.stringify(ops) })

describe('apply', () => {
  test('changes the named element only and bumps its version and nonce', () => {
    seed()
    const [a, b] = elements()

    const result = folder.run(['apply', ID, MOVE_A])

    expect(result).toEqual({ exit: 0, stdout: 'updated a\n', stderr: '' })
    expect(element('a')?.x).toBe(40)
    expect(element('a')?.version).toBeGreaterThan(a?.version ?? 0)
    expect(element('a')?.versionNonce).not.toBe(a?.versionNonce)
    expect(JSON.stringify(element('b'))).toBe(JSON.stringify(b))
  })

  test('reads stdin with - or no patch argument, and prints the ids as json', () => {
    seed()

    const result = patch(
      [
        { op: 'add', type: 'ellipse', id: 'c', x: 0, y: 200 },
        { op: 'delete', id: 'b' },
        { op: 'move', ids: ['a'], dx: 1, dy: 0 },
      ],
      ['--format', 'json'],
    )

    expect(result.exit).toBe(0)
    expect(JSON.parse(result.stdout)).toEqual({
      rev: expect.stringMatching(/^[0-9a-f]{64}$/),
      added: ['c'],
      updated: ['a'],
      deleted: ['b'],
    })
  })

  test('--dry-run prints the outline diff and leaves the file', () => {
    seed()
    const before = text()

    const result = folder.run(['apply', ID, MOVE_A, '--dry-run'])

    expect(result).toEqual({
      exit: 0,
      stdout: '- a rectangle x=0 y=0 w=160 h=80\n+ a rectangle x=40 y=0 w=160 h=80\n',
      stderr: '',
    })
    expect(text()).toBe(before)
  })

  test('--dry-run names a changed element whose outline line does not change, bound labels aside', () => {
    seed()
    patch([{ op: 'label', id: 'a', text: 'A' }])
    const red = { op: 'update', id: 'a', set: { strokeColor: 'red' } }

    expect(patch([red], ['--dry-run']).stdout).toBe('updated a\n')
    const moved = patch([{ op: 'move', ids: ['a'], dx: 40, dy: 0 }], ['--dry-run']).stdout
    expect(moved).toStartWith('- a rectangle')
    expect(moved).not.toContain('updated')
  })

  test('an invalid patch exits 2 with one line naming the operation and the field', () => {
    seed()
    const before = text()

    for (const [ops, line] of [
      [[{ op: 'nope' }], 'operation 0: unknown op "nope"'],
      [
        [
          { op: 'move', ids: ['gone'], dx: 0, dy: 0 },
          { op: 'move', ids: ['a'] },
        ],
        'operation 1: dx',
      ],
      [{ op: 'move' }, 'not a JSON array'],
    ] as const) {
      const result = patch(ops)

      expect(result.exit).toBe(2)
      expect(result.stderr).toContain(line)
      expect(result.stderr.trimEnd().split('\n')).toHaveLength(1)
    }
    expect(folder.run(['apply', ID], { stdin: '[' }).exit).toBe(2)
    expect(text()).toBe(before)
  })

  test('an unknown element id fails the whole patch with exit 1', () => {
    seed()
    const before = text()
    const labelled = { op: 'label', id: 'a', text: 'A' }

    expect(patch([labelled, { op: 'delete', id: 'gone' }])).toEqual({
      exit: 1,
      stdout: '',
      stderr: `operation 1: id: no element has the id "gone": run basalt-ui-draw show ${ID}\n`,
    })
    expect(text()).toBe(before)

    // The delete takes the label with it, so the later operation finds it gone only while applying.
    patch([{ op: 'add', type: 'rectangle', id: 'd', x: 0, y: 200, text: 'D' }])
    const label = elements().at(-1)?.id
    const late = patch([
      { op: 'delete', id: 'd' },
      { op: 'move', ids: [label], dx: 1, dy: 1 },
    ])

    expect(late.exit).toBe(1)
    expect(late.stderr).toContain('operation 1: no element has the id')
  })

  test('a second writer between read and save is a conflict', async () => {
    seed()
    const workspace = createFsWorkspace({ root: folder.root })
    const [apply] = applyCommands
    const raced = {
      ...workspace,
      read: async (id: string) => {
        const read = await workspace.read(id)
        await workspace.save(id, { ...read.doc, elements: [] }, read.rev)
        return read
      },
    }

    const running = apply?.run({
      root: folder.root,
      workspace: raced,
      args: [ID, MOVE_A],
      flags: {},
    })

    await expect(running).rejects.toMatchObject({
      exit: 1,
      message: `changed since read: run basalt-ui-draw show ${ID} and try again`,
    })
    expect(elements()).toEqual([])
    workspace.close()
  })
})
