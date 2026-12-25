// The three drawings a first visit starts with: made-up labels, no links, each small enough to read on a card.
import { applyOps } from 'basalt-ui-draw/core'
import type { DrawingFile, DrawingId, DrawingOp } from 'basalt-ui-draw/core'

export interface Sample {
  id: DrawingId
  doc: DrawingFile
}

const empty: DrawingFile = { type: 'excalidraw', version: 2, elements: [], appState: {}, files: {} }

type Box = [id: string, x: number, y: number, text: string, width?: number, height?: number]

const boxes = (list: Box[]): DrawingOp[] =>
  list.map(([id, x, y, text, width = 160, height = 80]) => ({
    op: 'add',
    type: 'rectangle',
    id,
    x,
    y,
    width,
    height,
    text,
  }))

const arrow = (from: string, to: string, label?: string): DrawingOp => ({
  op: 'connect',
  from,
  to,
  ...(label !== undefined && { label }),
})

const request: DrawingOp[] = [
  { op: 'add', type: 'text', id: 'title', x: 0, y: 0, text: 'How an order travels' },
  ...boxes([
    ['browser', 0, 80, 'Browser'],
    ['gateway', 280, 80, 'Gateway'],
    ['api', 560, 80, 'Order API'],
    ['queue', 560, 260, 'Queue'],
    ['worker', 280, 260, 'Worker'],
  ]),
  { op: 'add', type: 'ellipse', id: 'db', x: 860, y: 80, width: 180, height: 80, text: 'Database' },
  { op: 'add', type: 'ellipse', id: 'mail', x: 0, y: 260, width: 160, height: 80, text: 'Email' },
  arrow('browser', 'gateway', 'POST'),
  arrow('gateway', 'api'),
  arrow('api', 'db', 'write'),
  arrow('api', 'queue', 'publish'),
  arrow('queue', 'worker'),
  arrow('worker', 'mail', 'receipt'),
]

const release: DrawingOp[] = [
  { op: 'add', type: 'text', id: 'title', x: 0, y: 0, text: 'From commit to live' },
  ...boxes([
    ['commit', 0, 100, 'Commit'],
    ['build', 260, 100, 'Build and test'],
    ['deploy', 800, 100, 'Deploy'],
    ['live', 1060, 100, 'Live'],
    ['fix', 260, 320, 'Fix it'],
  ]),
  {
    op: 'add',
    type: 'diamond',
    id: 'green',
    x: 520,
    y: 60,
    width: 180,
    height: 160,
    text: 'Green?',
  },
  arrow('commit', 'build'),
  arrow('build', 'green'),
  arrow('green', 'deploy', 'yes'),
  arrow('deploy', 'live'),
  arrow('green', 'fix', 'no'),
  arrow('fix', 'build', 'push again'),
]

const phone: DrawingOp[] = [
  { op: 'add', type: 'rectangle', id: 'frame', x: 0, y: 0, width: 360, height: 640 },
  { op: 'add', type: 'text', id: 'title', x: 32, y: 32, text: 'Today' },
  { op: 'add', type: 'ellipse', id: 'avatar', x: 280, y: 24, width: 48, height: 48 },
  ...boxes([
    ['search', 32, 96, 'Search', 296, 56],
    ['first', 32, 176, 'Morning run', 296, 96],
    ['second', 32, 288, 'Call with Sam', 296, 96],
    ['third', 32, 400, 'Water the plants', 296, 96],
    ['add', 32, 544, 'Add a task', 296, 64],
  ]),
  { op: 'add', type: 'line', id: 'rule', x: 0, y: 520, width: 360, height: 0 },
  { op: 'add', type: 'text', id: 'note', x: 440, y: 200, text: 'Swipe to finish' },
  {
    op: 'add',
    type: 'arrow',
    id: 'pointer',
    x: 430,
    y: 214,
    width: -90,
    height: 0,
  },
]

// What a first visit got before: still recognised, so its owner is not offered an untouched one to move.
const service: DrawingOp[] = [
  { op: 'add', type: 'rectangle', id: 'web', x: 0, y: 40, width: 160, height: 80, text: 'Web app' },
  { op: 'add', type: 'rectangle', id: 'api', x: 280, y: 40, width: 160, height: 80, text: 'API' },
  {
    op: 'add',
    type: 'rectangle',
    id: 'db',
    x: 560,
    y: 40,
    width: 160,
    height: 80,
    text: 'Database',
  },
  { op: 'connect', from: 'web', to: 'api' },
  { op: 'connect', from: 'api', to: 'db' },
]

const plan: DrawingOp[] = [
  { op: 'add', type: 'rectangle', id: 'draft', x: 0, y: 60, width: 160, height: 80, text: 'Draft' },
  {
    op: 'add',
    type: 'diamond',
    id: 'check',
    x: 280,
    y: 20,
    width: 200,
    height: 160,
    text: 'Ready?',
  },
  { op: 'add', type: 'rectangle', id: 'ship', x: 600, y: 60, width: 160, height: 80, text: 'Ship' },
  { op: 'connect', from: 'draft', to: 'check' },
  { op: 'connect', from: 'check', to: 'ship', label: 'yes' },
]

const sketch: DrawingOp[] = [
  { op: 'add', type: 'text', id: 'title', x: 0, y: 0, text: 'Rough idea' },
  { op: 'add', type: 'ellipse', id: 'blob', x: 0, y: 60, width: 200, height: 120, text: 'Sun' },
  {
    op: 'add',
    type: 'rectangle',
    id: 'box',
    x: 280,
    y: 60,
    width: 160,
    height: 120,
    text: 'House',
  },
  { op: 'add', type: 'line', id: 'ground', x: 0, y: 220, width: 440, height: 0 },
]

function build(id: DrawingId, ops: DrawingOp[], style?: Record<string, unknown>): Sample {
  const result = applyOps(empty, ops, style === undefined ? {} : { style })
  if (!result.ok) throw new Error(`sample ${id}: ${result.errors.map((e) => e.message).join('; ')}`)
  return { id, doc: result.doc }
}

/** What a person sees of a drawing: not the ids, seeds and versions that differ between two builds of one sample. */
function looks(doc: DrawingFile): string {
  const shown = doc.elements
    .filter((element) => element['isDeleted'] !== true)
    .map((element) => {
      const text = element['originalText'] ?? element['text']
      return JSON.stringify([
        element['type'],
        element['x'],
        element['y'],
        // the editor measures a text's box with its own fonts
        element['type'] === 'text' ? null : [element['width'], element['height']],
        element['angle'],
        element['strokeColor'],
        element['backgroundColor'],
        text,
      ])
    })
  return shown.toSorted().join('\n')
}

/** Built when asked: each call returns fresh element ids and seeds. */
export function sampleDrawings(): Sample[] {
  return [
    build('Request path.excalidraw', request),
    build('Release flow.excalidraw', release),
    build('Phone screen.excalidraw', phone, { roughness: 2 }),
  ]
}

/** The samples of earlier first visits, which returning browsers still hold. */
export function earlierSampleDrawings(): Sample[] {
  return [
    build('Service diagram.excalidraw', service),
    build('Plan flow.excalidraw', plan),
    build('Rough sketch.excalidraw', sketch, { roughness: 2 }),
  ]
}

const allSamples = (): Sample[] => [...sampleDrawings(), ...earlierSampleDrawings()]

/** The paths a first visit ever stored a sample at. */
export const SAMPLE_IDS: ReadonlySet<DrawingId> = new Set(allSamples().map((sample) => sample.id))

/** Whether `doc` is still the sample a first visit put at `id`. */
export function isUntouchedSample(id: DrawingId, doc: DrawingFile): boolean {
  const sample = allSamples().find((one) => one.id === id)
  return sample !== undefined && looks(sample.doc) === looks(doc)
}
