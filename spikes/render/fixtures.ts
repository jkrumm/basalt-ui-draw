// Writes the ten made-up fixtures into fixtures/. Run: bun fixtures.ts
import { mkdirSync, writeFileSync } from 'node:fs'
import { PNG } from 'pngjs'

type El = Record<string, unknown>
let counter = 0
const seed = () => 1000 + 37 * ++counter

const base = (type: string, id: string, x: number, y: number, width: number, height: number, extra: El = {}): El => ({
  id, type, x, y, width, height, angle: 0, strokeColor: '#1e1e1e', backgroundColor: 'transparent', fillStyle: 'solid',
  strokeWidth: 2, strokeStyle: 'solid', roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: null,
  seed: seed(), version: 1, versionNonce: seed(), isDeleted: false, boundElements: null, updated: 1, link: null, locked: false,
  ...extra,
})

const rect = (id: string, x: number, y: number, w: number, h: number, extra: El = {}) =>
  base('rectangle', id, x, y, w, h, { roundness: { type: 3 }, ...extra })

const text = (id: string, x: number, y: number, value: string, extra: El = {}) =>
  base('text', id, x, y, value.length * 11, 25 * value.split('\n').length, {
    text: value, originalText: value, fontSize: 20, fontFamily: 5, textAlign: 'left', verticalAlign: 'top',
    containerId: null, autoResize: true, lineHeight: 1.25, ...extra,
  })

const labelled = (id: string, x: number, y: number, label: string, arrows: string[] = []) => [
  rect(id, x, y, 120, 60, { boundElements: [{ type: 'text', id: id + 't' }, ...arrows.map((a) => ({ type: 'arrow', id: a }))] }),
  text(id + 't', x + 60 - label.length * 5.5, y + 17, label, {
    containerId: id, textAlign: 'center', verticalAlign: 'middle', width: label.length * 11, height: 25,
  }),
]

const arrow = (id: string, x: number, y: number, dx: number, dy: number, from: string, to: string) =>
  base('arrow', id, x, y, Math.abs(dx), Math.abs(dy), {
    points: [[0, 0], [dx, dy]], lastCommittedPoint: null, startArrowhead: null, endArrowhead: 'arrow', elbowed: false,
    startBinding: { elementId: from, focus: 0, gap: 1 }, endBinding: { elementId: to, focus: 0, gap: 1 },
    roundness: { type: 2 },
  })

const scene = (elements: El[], appState: El = {}, files: El = {}) => ({
  type: 'excalidraw', version: 2, source: 'basalt-ui-draw-spike-render', elements,
  appState: { viewBackgroundColor: '#ffffff', ...appState }, files,
})

const fixtures: Record<string, unknown> = {}

// 1 one rectangle with a label
fixtures['01-rectangle-label'] = scene(labelled('r1', 0, 0, 'Hello'))

// 2 a flowchart of five labelled boxes joined by bound arrows
fixtures['02-flowchart'] = scene([
  ...labelled('a', 0, 0, 'Start', ['ab']),
  ...labelled('b', 200, 0, 'Parse', ['ab', 'bc', 'bd']),
  ...labelled('c', 400, 0, 'Render', ['bc']),
  ...labelled('d', 200, 120, 'Lint', ['bd', 'de']),
  ...labelled('e', 400, 120, 'Done', ['de']),
  arrow('ab', 121, 30, 78, 0, 'a', 'b'),
  arrow('bc', 321, 30, 78, 0, 'b', 'c'),
  arrow('bd', 260, 61, 0, 58, 'b', 'd'),
  arrow('de', 321, 150, 78, 0, 'd', 'e'),
])

// 3 ten text elements and dashed lines
fixtures['03-text-dashed'] = scene([
  ...Array.from({ length: 10 }, (_, i) => text('t' + i, 20 + (i % 2) * 260, 20 + Math.floor(i / 2) * 50, 'Line number ' + (i + 1))),
  ...Array.from({ length: 3 }, (_, i) =>
    base('line', 'l' + i, 20, 270 + i * 20, 480, 0, {
      points: [[0, 0], [480, 0]], lastCommittedPoint: null, startBinding: null, endBinding: null,
      startArrowhead: null, endArrowhead: null, strokeStyle: i === 1 ? 'dotted' : 'dashed',
    })),
])

// 4 a freehand stroke of 200 points and an ellipse
{
  const points: number[][] = []
  const pressures: number[] = []
  for (let i = 0; i < 200; i++) {
    const t = i / 199
    points.push([Math.round(t * 300 * 10) / 10, Math.round(Math.sin(t * Math.PI * 4) * 60 * 10) / 10])
    pressures.push(0.5)
  }
  fixtures['04-freedraw-ellipse'] = scene([
    base('freedraw', 'f1', 0, 70, 300, 120, { points, pressures, simulatePressure: true, lastCommittedPoint: null }),
    base('ellipse', 'e1', 340, 20, 140, 100, { backgroundColor: '#a5d8ff', roundness: { type: 2 } }),
  ])
}

// 5 an embedded 64 x 64 px PNG in files (generated here)
{
  const png = new PNG({ width: 64, height: 64 })
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++) {
      const i = (y * 64 + x) * 4
      const on = (x >> 3) % 2 === (y >> 3) % 2
      png.data[i] = on ? 224 : 32
      png.data[i + 1] = on ? 49 : 128
      png.data[i + 2] = on ? 49 : 224
      png.data[i + 3] = 255
    }
  const dataURL = 'data:image/png;base64,' + PNG.sync.write(png).toString('base64')
  fixtures['05-image'] = scene(
    [base('image', 'img1', 0, 0, 64, 64, { fileId: 'file1', status: 'saved', scale: [1, 1], crop: null })],
    {},
    { file1: { mimeType: 'image/png', id: 'file1', dataURL, created: 1 } },
  )
}

// 6 two frames with three shapes each
fixtures['06-frames'] = scene([
  ...[0, 1].flatMap((f) => {
    const fid = 'frame' + f
    const x0 = f * 360
    return [
      base('frame', fid, x0, 0, 320, 200, { name: 'Frame ' + (f + 1) }),
      rect(fid + 'a', x0 + 20, 30, 80, 60, { frameId: fid, backgroundColor: '#ffc9c9' }),
      base('ellipse', fid + 'b', x0 + 120, 30, 80, 60, { frameId: fid, backgroundColor: '#b2f2bb', roundness: { type: 2 } }),
      base('diamond', fid + 'c', x0 + 220, 20, 80, 80, { frameId: fid, backgroundColor: '#ffec99', roundness: { type: 2 } }),
    ]
  }),
])

// 7 dark theme with a background colour
fixtures['07-dark'] = scene(
  [
    rect('d1', 0, 0, 160, 80, { strokeColor: '#e9ecef', backgroundColor: '#364fc7' }),
    text('d2', 20, 25, 'Dark theme', { strokeColor: '#e9ecef' }),
  ],
  { theme: 'dark', viewBackgroundColor: '#1e2a38', exportWithDarkMode: true },
)

// 8 an embeddable element with customData.noteId
fixtures['08-embeddable'] = scene([
  base('embeddable', 'emb1', 0, 0, 320, 180, {
    link: 'https://example.com/note', customData: { noteId: 'note-0001' }, roundness: { type: 3 },
  }),
])

// 9 a grid of 200 small rectangles (compact: under 20 KB)
fixtures['09-grid-200'] = scene(
  Array.from({ length: 200 }, (_, i) => ({
    id: 'g' + i, type: 'rectangle', x: (i % 20) * 24, y: Math.floor(i / 20) * 24, width: 20, height: 20, seed: 5000 + i,
    strokeWidth: 1,
  })),
)

// 10 text with German umlauts, Japanese and an emoji
fixtures['10-unicode'] = scene([
  text('u1', 0, 0, 'Grüße: Äpfel, Öl, Übung, ß'),
  text('u2', 0, 40, 'こんにちは世界'),
  text('u3', 0, 80, 'Party 🎉 done'),
])

mkdirSync(new URL('./fixtures/', import.meta.url), { recursive: true })
for (const [name, value] of Object.entries(fixtures))
  writeFileSync(new URL('./fixtures/' + name + '.excalidraw', import.meta.url), JSON.stringify(value) + '\n')
