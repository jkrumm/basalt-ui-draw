import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { COMMANDS } from '../../src/cli/commands/registry.js'
import { cli, tempFolder } from './run.js'

const SKILL = resolve(import.meta.dir, '../../skill/SKILL.md')
const MARKER = '<!-- basalt-ui-draw:managed -->'
const text = readFileSync(SKILL, 'utf8')
const [, frontmatter = '', body = ''] = /^---\n([\s\S]*?)\n---\n\n?([\s\S]*)$/.exec(text) ?? []

/** The inline code spans and the fenced blocks of the text. */
function codeSpans(markdown: string): string[] {
  const fence = /^```[^\n]*\n([\s\S]*?)^```$/gm
  const fenced = [...markdown.matchAll(fence)].map(([, code = '']) => code)
  const inline = [...markdown.replace(fence, '').matchAll(/`([^`\n]+)`/g)]
  return [...fenced, ...inline.map(([, code = '']) => code)]
}

describe('the skill text', () => {
  test('quotes only verbs the CLI has', () => {
    const quoted = codeSpans(text).flatMap((code) =>
      [...code.matchAll(/basalt-ui-draw ([a-z][a-z-]*)/g)].map(([, verb = '']) => verb),
    )
    const known = new Set(COMMANDS.map((command) => command.name))
    expect(quoted.length).toBeGreaterThan(5)
    expect(quoted.filter((verb) => !known.has(verb))).toEqual([])
  })

  test('stays within the budgets of a skill', () => {
    const meta = Bun.YAML.parse(frontmatter) as { name: string; description: string }
    expect(meta.name).toBe('basalt-ui-draw')
    expect(meta.description.length).toBeLessThanOrEqual(600)
    expect(Buffer.byteLength(body)).toBeLessThanOrEqual(8000)
    expect(body.split('\n')[0]).toBe(MARKER)
  })
})

describe('basalt-ui-draw skill', () => {
  const folder = tempFolder()
  const installed = (): string => join(folder.root, 'skills', 'basalt-ui-draw', 'SKILL.md')
  const install = (...flags: string[]) =>
    cli(['skill', '--install', '--dir', join(folder.root, 'skills'), ...flags])

  test('prints the file', () => {
    expect(cli(['skill'])).toEqual({ exit: 0, stdout: text, stderr: '' })
  })

  test('needs no folder of drawings', () => {
    const env = { BASALT_UI_DRAW_ROOT: join(folder.root, 'missing') }
    expect(cli(['skill'], { env }).exit).toBe(0)
    expect(existsSync(join(folder.root, 'missing'))).toBe(false)
  })

  test('installs into .claude/skills of the current folder by default', () => {
    const result = cli(['skill', '--install'], { cwd: folder.root })
    expect(result.exit).toBe(0)
    const path = result.stdout.trim()
    expect(path.endsWith('/.claude/skills/basalt-ui-draw/SKILL.md')).toBe(true)
    expect(readFileSync(path, 'utf8')).toBe(text)
  })

  test('installs twice, and replaces an older managed copy', () => {
    expect(install()).toEqual({ exit: 0, stdout: `${installed()}\n`, stderr: '' })
    expect(install().exit).toBe(0)
    writeFileSync(installed(), `${MARKER}\nold\n`)
    expect(install().exit).toBe(0)
    expect(readFileSync(installed(), 'utf8')).toBe(text)
  })

  test('leaves a file it does not manage alone, unless forced', () => {
    mkdirSync(join(folder.root, 'skills', 'basalt-ui-draw'), { recursive: true })
    const foreign = `mine, which only names ${MARKER}\n`
    writeFileSync(installed(), foreign)
    const refused = install()
    expect(refused.exit).toBe(1)
    expect(refused.stderr).toContain('--force')
    expect(readFileSync(installed(), 'utf8')).toBe(foreign)
    expect(install('--force').exit).toBe(0)
    expect(readFileSync(installed(), 'utf8')).toBe(text)
  })

  test('refuses --dir without --install and writes nothing', () => {
    const result = cli(['skill', '--dir', join(folder.root, 'skills')])
    expect(result.exit).toBe(2)
    expect(existsSync(join(folder.root, 'skills'))).toBe(false)
  })
})
