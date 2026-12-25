import { beforeAll, describe, expect, test } from 'bun:test'
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { inflateSync } from 'node:zlib'
import { findingsOf, zeroLengthArrows } from '../../src/cli/commands/render.js'
import { ENGINE_COMMAND } from '../../src/cli/excalidraw.js'
import { parseDrawing } from '../../src/core/index.js'
import manifest from '../../package.json' with { type: 'json' }
import { shellPath } from '../browser/chrome.js'
import { tempFolder } from './run.js'

const folder = tempFolder()
const FIXTURES = resolve(import.meta.dir, 'fixtures')
const fileOf = (name: string): string => join(folder.root, name)
const copy = (name: string): void => copyFileSync(join(FIXTURES, name), fileOf(name))

const BROWSERS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/opt/google/chrome/chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/microsoft-edge',
]
const withoutBrowser = !BROWSERS.some((path) => existsSync(path))
/** Starting and closing a browser takes seconds; the official CLI takes ten to close Google Chrome. */
const SLOW = 120_000

describe('the arguments of render, check and mermaid', () => {
  test('a wrong flag is a usage error before a browser starts', () => {
    copy('two-boxes.excalidraw')
    for (const args of [
      ['--as', 'gif'],
      ['--scale', '5'],
      ['--scale', 'x'],
      ['--preview', '--out', 'x.svg'],
      ['--preview', '--dark'],
      ['--out', fileOf('two-boxes.excalidraw')],
    ]) {
      const result = folder.run(['render', 'two-boxes.excalidraw', ...args])

      expect(result.exit).toBe(2)
      expect(result.stderr.trim().split('\n')).toHaveLength(1)
      expect(result.stderr).toContain('run basalt-ui-draw render --help')
    }
  })

  test('a missing drawing is exit 4', () => {
    expect(folder.run(['render', 'none.excalidraw']).exit).toBe(4)
    expect(folder.run(['check', 'none.excalidraw']).exit).toBe(4)
  })

  test('mermaid needs --from, and refuses an id that is taken', () => {
    copy('two-boxes.excalidraw')

    expect(folder.run(['mermaid', 'flow']).exit).toBe(2)
    const taken = folder.run(['mermaid', 'two-boxes', '--from', join(FIXTURES, 'flow.mmd')])
    expect(taken).toEqual({
      exit: 1,
      stdout: '',
      stderr: 'two-boxes.excalidraw already exists: run basalt-ui-draw show two-boxes.excalidraw\n',
    })
  })

  test('a missing browser is one line that names one', () => {
    copy('two-boxes.excalidraw')
    const env = { EXCALIDRAW_BROWSER_PATH: fileOf('no-browser') }
    for (const command of ['render', 'check']) {
      const result = folder.run([command, 'two-boxes.excalidraw'], { env })

      expect(result.exit).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr.trim().split('\n')).toHaveLength(1)
      expect(result.stderr).toContain('a Chrome, Edge or Firefox is needed')
    }
  })
})

describe('the findings of a check', () => {
  test('a finding names its first element, and an unfinished check is a warning', () => {
    const report = JSON.stringify({
      issues: [
        {
          type: 'shape_overlap',
          severity: 'warning',
          elementIds: ['a', 'b'],
          message: 'a covers\nb',
        },
        { type: 'check_incomplete', severity: 'warning', message: 'too many elements' },
      ],
    })

    expect(findingsOf(report)).toEqual({
      findings: [
        {
          rule: 'shape_overlap',
          elementId: 'a',
          elementIds: ['a', 'b'],
          severity: 'warning',
          message: 'a covers b',
        },
      ],
      incomplete: ['too many elements'],
    })
  })
})

/** The fixture with its arrow cut to `points`. */
function arrowOf(points: [number, number][]): string {
  const doc = JSON.parse(readFileSync(join(FIXTURES, 'unbound-arrow.excalidraw'), 'utf8'))
  doc.elements = doc.elements.map((element: { type: string }) =>
    element.type === 'arrow' ? { ...element, points } : element,
  )
  return JSON.stringify(doc)
}

describe('an arrow with no length', () => {
  test('is a finding at 1 px or less, not when it goes anywhere', () => {
    const rulesOf = (points: [number, number][]) => {
      const parsed = parseDrawing(arrowOf(points))
      if (!parsed.ok) throw new Error('the fixture does not parse')
      return zeroLengthArrows(parsed.doc).map((found) => `${found.elementId}: ${found.rule}`)
    }

    for (const points of [
      [
        [0, 0],
        [1, 0],
      ],
      [
        [0, 0],
        [0, 0],
      ],
    ] as [number, number][][]) {
      expect(rulesOf(points)).toEqual(['ar1: zero_length_arrow'])
    }
    expect(
      rulesOf([
        [0, 0],
        [40, 0],
      ]),
    ).toEqual([])
    // A loop ends where it starts and is still drawn.
    expect(
      rulesOf([
        [0, 0],
        [40, 40],
        [0, 0],
      ]),
    ).toEqual([])
  })

  test.skipIf(withoutBrowser)(
    'makes check exit 1, on the browser the CLI finds by itself',
    () => {
      writeFileSync(
        fileOf('short.excalidraw'),
        arrowOf([
          [0, 0],
          [1, 0],
        ]),
      )
      const result = folder.run(['check', 'short.excalidraw'])

      // first, so a browser that failed says why
      expect(result.stderr).not.toContain('cannot check')
      expect(result.exit).toBe(1)
      expect(result.stdout).toStartWith('short.excalidraw:ar1: zero_length_arrow: ')
    },
    SLOW,
  )
})

describe('the command that brings the optional peers', () => {
  test('pins the tested versions, and README and skill quote it', () => {
    for (const name of ['@excalidraw/cli', 'playwright-core', '@excalidraw/excalidraw'] as const) {
      expect(ENGINE_COMMAND).toContain(` -p ${name}@${manifest.devDependencies[name]} `)
    }
    for (const path of ['../../../../README.md', '../../skill/SKILL.md']) {
      expect(readFileSync(resolve(import.meta.dir, path), 'utf8')).toContain(ENGINE_COMMAND)
    }
  })
})

describe('with a browser', () => {
  /** Playwright's headless shell closes at once. The `check` above runs without this, on the browser the CLI finds by itself. */
  let shell: { EXCALIDRAW_BROWSER_PATH: string }
  beforeAll(async () => {
    shell = { EXCALIDRAW_BROWSER_PATH: await shellPath() }
  }, SLOW)

  test.skipIf(withoutBrowser)(
    'render writes a PNG, and an SVG that carries its fonts',
    () => {
      copy('unbound-arrow.excalidraw')
      const png = folder.run(['render', 'unbound-arrow.excalidraw', '--out', fileOf('o.png')])
      const svg = folder.run([
        'render',
        'unbound-arrow.excalidraw',
        '--as',
        'svg',
        '--out',
        fileOf('o.svg'),
      ])

      expect(png).toEqual({ exit: 0, stdout: `${fileOf('o.png')}\n`, stderr: '' })
      expect(readFileSync(fileOf('o.png')).subarray(1, 4).toString()).toBe('PNG')
      expect(svg.exit).toBe(0)
      const text = readFileSync(fileOf('o.svg'), 'utf8')
      expect(text).toStartWith('<svg')
      expect(text).toContain('url(data:font/woff2')
      expect(text).not.toContain('url(https:')
    },
    SLOW,
  )

  test.skipIf(withoutBrowser)(
    'render --preview writes the SVG under the cache folder, keyed by the scene',
    () => {
      copy('two-boxes.excalidraw')
      const env = { XDG_CACHE_HOME: fileOf('cache') }
      const result = folder.run(['render', 'two-boxes.excalidraw', '--preview'], { env })

      expect(result.exit).toBe(0)
      const path = result.stdout.trim()
      expect(path).toStartWith(fileOf('cache/basalt-ui-draw/previews/'))
      expect(path).toEndWith('.svg')
      expect(readFileSync(path, 'utf8')).toStartWith('<svg')
    },
    SLOW,
  )

  test.skipIf(withoutBrowser)(
    'render --background none leaves the page unpainted: the corner pixel is transparent',
    () => {
      copy('two-boxes.excalidraw')
      const result = folder.run([
        'render',
        'two-boxes.excalidraw',
        '--background',
        'none',
        '--out',
        fileOf('none.png'),
      ])

      expect(result.exit).toBe(0)
      const png = readFileSync(fileOf('none.png'))
      const data: Buffer[] = []
      for (let at = 8; at < png.length;) {
        const length = png.readUInt32BE(at)
        if (png.toString('latin1', at + 4, at + 8) === 'IDAT')
          data.push(png.subarray(at + 8, at + 8 + length))
        at += 12 + length
      }
      // 8 bit RGBA; the first scanline has no row above, so its first pixel is stored as it is whatever the filter
      expect([...inflateSync(Buffer.concat(data)).subarray(1, 5)]).toEqual([0, 0, 0, 0])
    },
    SLOW,
  )

  test.skipIf(withoutBrowser)(
    'render turns the label of a rotated shape with it, as the editor does',
    () => {
      folder.run(['new', 'turned'])
      writeFileSync(
        fileOf('turned.json'),
        JSON.stringify([
          { op: 'add', type: 'rectangle', id: 'A', x: 0, y: 0, text: 'turned' },
          { op: 'update', id: 'A', set: { angle: Math.PI / 2 } },
        ]),
      )
      expect(folder.run(['apply', 'turned.excalidraw', fileOf('turned.json')]).exit).toBe(0)
      const result = folder.run(
        ['render', 'turned.excalidraw', '--as', 'svg', '--out', fileOf('turned.svg')],
        { env: shell },
      )

      expect(result.exit).toBe(0)
      const svg = readFileSync(fileOf('turned.svg'), 'utf8')
      const label = /<g transform="[^"]*rotate\(([0-9.]+)[^>]*>\s*<text/.exec(svg)
      expect(Number(label?.[1])).toBe(90)
    },
    SLOW,
  )

  test.skipIf(withoutBrowser)(
    'render refuses a background that is no colour',
    () => {
      copy('two-boxes.excalidraw')
      const result = folder.run(['render', 'two-boxes.excalidraw', '--background', 'nonsense'])

      expect(result.exit).toBe(1)
      expect(result.stderr).toContain('nonsense is not a CSS colour')
    },
    SLOW,
  )

  test(
    'check is silent on a clean drawing and names an unbound arrow',
    () => {
      copy('two-boxes.excalidraw')
      copy('unbound-arrow.excalidraw')

      expect(folder.run(['check', 'two-boxes.excalidraw'], { env: shell })).toEqual({
        exit: 0,
        stdout: '',
        stderr: '',
      })
      const unbound = folder.run(['check', 'unbound-arrow.excalidraw'], { env: shell })
      expect(unbound.exit).toBe(1)
      expect(unbound.stdout).toStartWith('unbound-arrow.excalidraw:ar1: unbound_arrow_end: ')
    },
    SLOW,
  )

  test(
    'mermaid creates a drawing from a definition, and refuses one it cannot read',
    () => {
      const made = folder.run(['mermaid', 'flow', '--from', join(FIXTURES, 'flow.mmd')], {
        env: shell,
      })

      expect(made).toEqual({ exit: 0, stdout: 'created flow.excalidraw\n', stderr: '' })
      const outline = folder.run(['show', 'flow.excalidraw']).stdout
      expect(outline).toContain('"Start"')
      expect(outline).toContain('"End"')

      writeFileSync(fileOf('bad.mmd'), 'nonsense')
      const bad = folder.run(['mermaid', 'bad', '--from', fileOf('bad.mmd')], { env: shell })
      expect(bad.exit).toBe(1)
      expect(bad.stderr.trim().split('\n')).toHaveLength(1)
      expect(existsSync(fileOf('bad.excalidraw'))).toBe(false)
    },
    SLOW,
  )
})
