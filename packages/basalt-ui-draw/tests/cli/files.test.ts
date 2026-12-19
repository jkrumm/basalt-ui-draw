import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { CLI, HELLO, cli, tempFolder } from './run.js'

const folder = tempFolder()
const fileOf = (id: string): string => join(folder.root, id)
const json = (id: string): unknown => JSON.parse(readFileSync(fileOf(id), 'utf8'))

describe('new, ls, mv, rm and restore', () => {
  test('new writes an empty version 2 file and appends the extension', () => {
    const result = folder.run(['new', 'notes/a'])

    expect(result).toEqual({ exit: 0, stdout: 'created notes/a.excalidraw\n', stderr: '' })
    expect(json('notes/a.excalidraw')).toMatchObject({
      type: 'excalidraw',
      version: 2,
      elements: [],
    })
  })

  test('new --from takes a file or stdin, and refuses an invalid drawing', () => {
    expect(folder.run(['new', 'a', '--from', HELLO]).exit).toBe(0)
    expect(
      folder.run(['new', 'b', '--from', '-'], { stdin: readFileSync(HELLO, 'utf8') }).exit,
    ).toBe(0)
    expect(json('b.excalidraw')).toEqual(json('a.excalidraw'))

    const bad = folder.run(['new', 'c', '--from', '-'], { stdin: '{"type":"excalidraw"}' })
    expect(bad.exit).toBe(1)
    expect(bad.stderr.trimEnd().split('\n')).toHaveLength(1)
    expect(existsSync(fileOf('c.excalidraw'))).toBe(false)
  })

  test('new over an existing drawing is a conflict that leaves it', () => {
    folder.run(['new', 'a', '--from', HELLO])
    const before = readFileSync(fileOf('a.excalidraw'), 'utf8')

    expect(folder.run(['new', 'a'])).toEqual({
      exit: 1,
      stdout: '',
      stderr: 'changed since read: run basalt-ui-draw show a.excalidraw and try again\n',
    })
    expect(readFileSync(fileOf('a.excalidraw'), 'utf8')).toBe(before)
  })

  test('ls lists id, last change and element count, by folder', () => {
    folder.run(['new', 'notes/a', '--from', HELLO])
    folder.run(['new', 'b'])
    writeFileSync(fileOf('broken.excalidraw'), 'not json')

    const rows = JSON.parse(folder.run(['ls', '--format', 'json']).stdout) as unknown[]
    expect(rows).toEqual([
      { id: 'b.excalidraw', updated: expect.any(String), elements: 0 },
      { id: 'broken.excalidraw', updated: expect.any(String), elements: null },
      { id: 'notes/a.excalidraw', updated: expect.any(String), elements: 1 },
    ])
    expect(folder.run(['ls', 'notes/']).stdout).toMatch(/^notes\/a\.excalidraw \S+ 1 elements\n$/)
    expect(folder.run(['ls', 'none']).stdout).toBe('')
  })

  test('mv renames, and refuses a taken or a missing id', () => {
    folder.run(['new', 'a'])
    folder.run(['new', 'b'])

    expect(folder.run(['mv', 'a.excalidraw', 'b.excalidraw']).exit).toBe(1)
    expect(folder.run(['mv', 'a.excalidraw', 'c/d.excalidraw']).exit).toBe(0)
    expect(existsSync(fileOf('c/d.excalidraw'))).toBe(true)
    expect(folder.run(['mv', 'a.excalidraw', 'e.excalidraw']).exit).toBe(4)
  })

  test('rm moves to the trash and restore brings it back', () => {
    folder.run(['new', 'notes/a'])

    const removed = folder.run(['rm', 'notes/a.excalidraw'])
    expect(removed.stdout).toContain('basalt-ui-draw restore notes/a.excalidraw')
    expect(existsSync(fileOf('notes/a.excalidraw'))).toBe(false)
    expect(folder.run(['ls', '--trash']).stdout).toStartWith('notes/a.excalidraw ')

    expect(folder.run(['restore', 'notes/a.excalidraw']).exit).toBe(0)
    expect(existsSync(fileOf('notes/a.excalidraw'))).toBe(true)
    expect(folder.run(['restore', 'notes/a.excalidraw'])).toMatchObject({
      exit: 4,
      stderr: expect.stringContaining('run basalt-ui-draw ls --trash'),
    })
  })

  test('the root comes from --root, then the environment, then the current directory', () => {
    folder.run(['new', 'a'])

    expect(cli(['ls'], { env: { BASALT_UI_DRAW_ROOT: folder.root } }).stdout).toStartWith('a.')
    expect(cli(['ls'], { cwd: folder.root }).stdout).toStartWith('a.')
    const missing = cli(['ls', '--root', fileOf('nowhere')])
    expect(missing.exit).toBe(4)
    expect(existsSync(fileOf('nowhere'))).toBe(false)
  })
})

describe('the contract every command shares', () => {
  test.each([
    [['bogus'], 'bogus'],
    [['ls', '--bogus'], '--bogus'],
    [['rm', 'a.excalidraw', '--trash'], '--trash'],
    [['--bogus', 'ls'], '--bogus'],
    [['ls', '--format', 'xml'], 'xml'],
    [['ls', 'a', 'b'], 'b'],
    [['show'], 'show'],
    [['new', 'a', '--from'], '--from'],
    [[], 'no command'],
  ])('%p exits 2 with one line that names the word', (args, word) => {
    const result = folder.run(args)

    expect(result.exit).toBe(2)
    expect(result.stdout).toBe('')
    expect(result.stderr.trimEnd().split('\n')).toHaveLength(1)
    expect(result.stderr).toContain(word)
    expect(result.stderr).toEndWith('run basalt-ui-draw --help\n')
    expect(readdirSync(folder.root)).toEqual([])
  })

  test('an id that leaves the root is refused', () => {
    expect(folder.run(['new', '../x']).exit).toBe(2)
    expect(existsSync(join(folder.root, '../x.excalidraw'))).toBe(false)
  })

  test('the help is one line per command and at most 4000 bytes', () => {
    const { exit, stdout } = cli(['--help'])

    expect(exit).toBe(0)
    expect(Buffer.byteLength(stdout)).toBeLessThanOrEqual(4000)
    for (const name of [
      'ls',
      'new',
      'mv',
      'rm',
      'restore',
      'show',
      'history',
      'search',
      'import',
    ]) {
      expect(stdout.split('\n').filter((line) => line.startsWith(`  ${name} `))).toHaveLength(1)
    }
    expect(cli(['rm', '--help']).stdout).toStartWith('basalt-ui-draw rm <id>\n')
  })

  test('src/cli uses no Bun global, so the published bin runs under Node', () => {
    const source = resolve(CLI, '..')
    for (const name of readdirSync(source, { recursive: true, encoding: 'utf8' })) {
      if (name.endsWith('.ts')) {
        expect(readFileSync(join(source, name), 'utf8')).not.toContain('Bun.')
      }
    }
  })
})

const BUILT = resolve(import.meta.dir, '../../dist/cli/index.js')
const NODE = Bun.which('node')

// `make check` builds before it tests; a bare `bun test` in a fresh clone has no dist.
test.skipIf(!existsSync(BUILT) || NODE === null)('the built bin runs under Node', () => {
  const child = Bun.spawnSync([NODE as string, BUILT, '--root', folder.root, 'new', 'a'])

  expect(child.stderr.toString()).toBe('')
  expect(child.exitCode).toBe(0)
})
