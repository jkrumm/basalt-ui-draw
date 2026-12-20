// The three drawings a first visit starts with: made-up labels, no links, each a handful of elements.
import { applyOps } from 'basalt-ui-draw/core'
import type { DrawingFile, DrawingId, DrawingOp } from 'basalt-ui-draw/core'

export interface Sample {
  id: DrawingId
  doc: DrawingFile
}

const empty: DrawingFile = { type: 'excalidraw', version: 2, elements: [], appState: {}, files: {} }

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

/** Whether `doc` is still the sample a first visit put at `id`. */
export function isUntouchedSample(id: DrawingId, doc: DrawingFile): boolean {
  const sample = sampleDrawings().find((one) => one.id === id)
  return sample !== undefined && looks(sample.doc) === looks(doc)
}

/** Built when asked: each call returns fresh element ids and seeds. */
export function sampleDrawings(): Sample[] {
  return [
    build('Service diagram.excalidraw', service),
    build('Plan flow.excalidraw', plan),
    build('Rough sketch.excalidraw', sketch, { roughness: 2 }),
  ]
}
