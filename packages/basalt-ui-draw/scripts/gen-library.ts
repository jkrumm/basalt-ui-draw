#!/usr/bin/env bun
/**
 * Writes the shipped shape library and the drawing templates, both as data: the basalt architecture set
 * (`src/react/library/basalt-architecture.json`) and the templates (`templates.json`). Every element is built by
 * the core's `applyOps` with a seeded generator, so a run is reproducible, and every colour is one of
 * `drawPalette()`'s. `--check` writes nothing and fails when a committed file differs from what this builds.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { applyOps } from '../src/core/ops.ts'
import type { DrawingOp } from '../src/core/ops.ts'
import type { DrawingElement, DrawingFile } from '../src/core/format.ts'
import { drawPalette } from '../src/react/theme/palette.ts'

const DIR = resolve(import.meta.dirname, '../src/react/library')

/** The editor's id of Nunito, its normal font, as a file stores it. */
const NUNITO = 6
/** A fixed `updated` and `created`: a generated file says nothing about when it was generated. */
const EPOCH = 1

const palette = drawPalette()
const [blue, orange, red, turquoise, green] = palette.series
const ink = palette.stroke

/** The digits of a fractional index, in their sort order: enough for 62 elements. */
const INDEX_DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
/** Where a template starts, clear of the editor's menu and toolbar when it opens unscrolled. */
const MARGIN = { x: 160, y: 140 }

/** Mulberry32: the same seed gives the same ids, seeds and nonces. */
function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const EMPTY: DrawingFile = { type: 'excalidraw', version: 2, elements: [] }

/** The elements the operations draw, with ids `<prefix>-<n>` and version 1. */
function build(prefix: string, seed: number, ops: readonly DrawingOp[]): DrawingElement[] {
  let next = 0
  const result = applyOps(EMPTY, ops, {
    ids: () => `${prefix}-${++next}`,
    random: seeded(seed),
    now: () => EPOCH,
    style: { strokeColor: ink, backgroundColor: palette.fill, fontFamily: NUNITO },
  })
  if (!result.ok) {
    throw new Error(
      `${prefix}: ${result.errors.map((e) => `op ${e.index}: ${e.message}`).join('; ')}`,
    )
  }
  // Without an `index` the editor gives an element one on restore and a random versionNonce with it, and its library
  // then takes the same shipped item for a new one.
  return result.doc.elements.map((element, position) => ({
    ...element,
    index: `a${INDEX_DIGITS.charAt(position)}`,
    version: 1,
  }))
}

type Style = Record<string, unknown>

const ROUNDED = { roundness: { type: 3 } }

const box = (
  id: string,
  [x, y, width, height]: readonly [number, number, number, number],
  style: Style,
  text?: string,
  type: 'rectangle' | 'ellipse' | 'diamond' = 'rectangle',
): DrawingOp => ({
  op: 'add',
  type,
  id,
  x,
  y,
  width,
  height,
  style,
  ...(text !== undefined && { text }),
})

const line = (
  id: string,
  [x, y, width, height]: readonly [number, number, number, number],
  style: Style,
): DrawingOp => ({ op: 'add', type: 'line', id, x, y, width, height, style })

/** A free text centred in the box. */
const label = (
  id: string,
  [x, y, width, height]: readonly [number, number, number, number],
  text: string,
  style: Style,
): DrawingOp => ({ op: 'add', type: 'text', id, x, y, width, height, text, style })

interface Item {
  name: string
  ops: (id: (part: string) => string) => DrawingOp[]
}

const ITEMS: readonly Item[] = [
  {
    name: 'Service',
    ops: (id) => [box(id('box'), [0, 0, 160, 80], { strokeColor: blue, ...ROUNDED }, 'Service')],
  },
  {
    name: 'Database',
    ops: (id) => {
      const style = { strokeColor: orange }
      return [
        box(id('top'), [0, 0, 140, 30], style, undefined, 'ellipse'),
        line(id('left'), [0, 15, 0, 80], style),
        line(id('right'), [140, 15, 0, 80], style),
        line(id('bottom'), [0, 95, 140, 0], style),
        {
          op: 'update',
          id: id('bottom'),
          set: {
            points: [
              [0, 0],
              [20, 10],
              [70, 15],
              [120, 10],
              [140, 0],
            ],
            height: 15,
            roundness: { type: 2 },
          },
        },
        label(id('name'), [20, 48, 100, 25], 'Database', style),
      ]
    },
  },
  {
    name: 'Queue',
    ops: (id) => {
      const style = { strokeColor: turquoise }
      return [
        box(id('box'), [0, 0, 200, 70], style),
        line(id('slot-1'), [125, 0, 0, 70], style),
        line(id('slot-2'), [150, 0, 0, 70], style),
        line(id('slot-3'), [175, 0, 0, 70], style),
        label(id('name'), [20, 23, 85, 25], 'Queue', style),
      ]
    },
  },
  {
    name: 'Client',
    ops: (id) => {
      const style = { strokeColor: green }
      return [
        box(id('screen'), [0, 0, 160, 90], { ...style, ...ROUNDED }, 'Client'),
        line(id('neck'), [80, 90, 0, 20], style),
        line(id('base'), [45, 110, 70, 0], style),
      ]
    },
  },
  {
    name: 'User',
    ops: (id) => {
      const style = { strokeColor: ink }
      return [
        box(id('head'), [24, 0, 32, 32], style, undefined, 'ellipse'),
        line(id('body'), [40, 32, 0, 36], style),
        line(id('arms'), [16, 46, 48, 0], style),
        line(id('leg-left'), [40, 68, -20, 30], style),
        line(id('leg-right'), [40, 68, 20, 30], style),
        label(id('name'), [10, 104, 60, 25], 'User', style),
      ]
    },
  },
  {
    name: 'External system',
    ops: (id) => [
      box(
        id('box'),
        [0, 0, 200, 80],
        { strokeColor: red, strokeStyle: 'dashed', ...ROUNDED },
        'External system',
      ),
    ],
  },
  {
    name: 'Boundary',
    ops: (id) => [
      box(id('box'), [0, 0, 360, 240], { strokeStyle: 'dashed', strokeWidth: 1, ...ROUNDED }),
      label(id('name'), [16, 12, 100, 25], 'Boundary', {
        textAlign: 'left',
        verticalAlign: 'top',
      }),
    ],
  },
  {
    name: 'Labelled arrow',
    ops: (id) => [
      {
        op: 'add',
        type: 'arrow',
        id: id('arrow'),
        x: 0,
        y: 0,
        width: 180,
        height: 0,
        text: 'label',
      },
    ],
  },
]

function library(): unknown {
  return {
    type: 'excalidrawlib',
    version: 2,
    source: 'basalt-ui-draw',
    libraryItems: ITEMS.map((item, index) => {
      const slug = item.name.toLowerCase().replaceAll(' ', '-')
      const id = (part: string): string => `basalt-${slug}-${part}`
      const ops = item.ops(id)
      const added = ops.flatMap((op) => (op.op === 'add' && op.id !== undefined ? [op.id] : []))
      if (added.length > 1) ops.push({ op: 'group', ids: added, groupId: `basalt-${slug}` })
      return {
        id: `basalt:${slug}`,
        status: 'published',
        name: item.name,
        created: EPOCH,
        elements: build(`basalt-${slug}`, index + 1, ops),
      }
    }),
  }
}

const connect = (id: string, from: string, to: string, text?: string): DrawingOp => ({
  op: 'connect',
  id,
  from,
  to,
  ...(text !== undefined && { label: text }),
})

function template(
  name: string,
  seed: number,
  ops: readonly DrawingOp[],
  appState: Record<string, unknown> = {},
): { name: string; doc: DrawingFile } {
  const slug = name.toLowerCase().replaceAll(' ', '-')
  return {
    name,
    doc: {
      type: 'excalidraw',
      version: 2,
      source: 'basalt-ui-draw',
      elements: build(slug, seed, ops).map((element) => ({
        ...element,
        x: element.x + MARGIN.x,
        y: element.y + MARGIN.y,
      })),
      appState: { viewBackgroundColor: palette.background, ...appState },
      files: {},
    },
  }
}

function templates(): unknown {
  return [
    template('Architecture overview', 101, [
      box('user', [0, 180, 120, 80], {}, 'User', 'ellipse'),
      box('client', [220, 180, 160, 80], { strokeColor: green, ...ROUNDED }, 'Client'),
      box('boundary', [460, 40, 480, 360], { strokeStyle: 'dashed', strokeWidth: 1, ...ROUNDED }),
      label('boundary-name', [480, 56, 100, 25], 'Our system', {
        textAlign: 'left',
        verticalAlign: 'top',
      }),
      box('service', [500, 180, 160, 80], { strokeColor: blue, ...ROUNDED }, 'Service'),
      box('database', [740, 100, 160, 80], { strokeColor: orange, ...ROUNDED }, 'Database'),
      box('queue', [740, 260, 160, 80], { strokeColor: turquoise, ...ROUNDED }, 'Queue'),
      box(
        'external',
        [1040, 180, 200, 80],
        { strokeColor: red, strokeStyle: 'dashed', ...ROUNDED },
        'External system',
      ),
      connect('user-client', 'user', 'client'),
      connect('client-service', 'client', 'service'),
      connect('service-database', 'service', 'database'),
      connect('service-queue', 'service', 'queue'),
      connect('queue-external', 'queue', 'external'),
    ]),
    template('Flow with decisions', 102, [
      box('start', [20, 0, 160, 60], { strokeColor: green }, 'Start', 'ellipse'),
      box('step', [20, 120, 160, 70], { strokeColor: blue, ...ROUNDED }, 'Step'),
      box('decision', [0, 240, 200, 110], { strokeColor: orange }, 'Ready?', 'diamond'),
      box('fix', [320, 260, 160, 70], { strokeColor: red, ...ROUNDED }, 'Fix it'),
      box('ship', [20, 420, 160, 70], { strokeColor: blue, ...ROUNDED }, 'Ship it'),
      box('end', [20, 540, 160, 60], { strokeColor: green }, 'Done', 'ellipse'),
      connect('start-step', 'start', 'step'),
      connect('step-decision', 'step', 'decision'),
      connect('decision-fix', 'decision', 'fix', 'no'),
      connect('fix-step', 'fix', 'step'),
      connect('decision-ship', 'decision', 'ship', 'yes'),
      connect('ship-end', 'ship', 'end'),
    ]),
    template('Blank with grid', 103, [], { gridModeEnabled: true, gridSize: 20 }),
  ]
}

const FILES: readonly (readonly [string, () => unknown])[] = [
  ['basalt-architecture.json', library],
  ['templates.json', templates],
]

/** The same JSON whatever the committed file's layout (the formatter owns that). */
const canonical = (value: unknown): string => JSON.stringify(value)

if (process.argv.includes('--check')) {
  const stale = FILES.filter(([name, make]) => {
    try {
      return canonical(JSON.parse(readFileSync(join(DIR, name), 'utf8'))) !== canonical(make())
    } catch {
      return true
    }
  }).map(([name]) => name)
  if (stale.length > 0) {
    console.error(
      `gen-library: stale: ${stale.join(', ')}; run bun packages/basalt-ui-draw/scripts/gen-library.ts`,
    )
    process.exit(1)
  }
} else {
  for (const [name, make] of FILES) {
    writeFileSync(join(DIR, name), `${JSON.stringify(make(), null, 2)}\n`)
  }
  console.log(`gen-library: ${FILES.length} files written`)
}
