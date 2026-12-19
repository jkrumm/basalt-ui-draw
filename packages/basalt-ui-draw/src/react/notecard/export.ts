// How a note card leaves the page. The spike (docs/spikes/engine.md, M5) found that the editor's export is a pure
// function of the elements: it cannot call `renderEmbeddable`, so an embeddable exports as a frame and a link.
// Outcome `placeholder`: for the export copy only, never in the saved file, each note card becomes an image
// element of the same place and size, a PNG title card (the title and the first three lines of the note) drawn
// on an offscreen canvas in the palette's colours and added to `files`.
// The editor's own export menu does not run the transforms: a host's export path awaits `prepare(elements)` and then
// calls `runExportTransforms` on the scene it hands the editor (fixtures/notecard-host shows the order).
// Decided: the card draws what its cards on the page last read, and `prepare` reads the rest first, because an
// export transform is synchronous and the host's `resolve` is not. Revert: make `ExportTransform` accept a promise.

import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { BinaryFileData, BinaryFiles } from '@excalidraw/excalidraw/types'
import { BASALT } from 'basalt-ui/tokens'
import { registerExportTransform } from '../canvas/extensions.js'
import type { ExportScene } from '../canvas/extensions.js'
import { noteIdOf } from './embed.js'
import { knownNote, loadNote } from './notes.js'
import type { NoteContent, NoteHost } from './notes.js'

/** What the spike's M5 row decided; the browser test reads the spike's table and fails if the two differ. */
export const NOTE_CARD_EXPORT: 'rendered' | 'placeholder' = 'placeholder'

export const TITLE_CARD_LINES = 3
const SCALE = 2

/** What a title card shows. */
export interface TitleCard {
  title: string
  lines: string[]
  width: number
  height: number
}

/** Draws a title card and returns it as a PNG data URL. */
export type CardPainter = (card: TitleCard) => string

const HEADING = /^#{1,6}\s+/
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/
const QUOTE = /^>\s?/
const LINK = /!?\[([^\]]*)\]\([^)]*\)/g
const DOUBLE_SPAN = /(\*\*|~~)(\S(?:.*?\S)?)\1/g
const UNDERSCORE_SPAN = /(^|\W)__(\S(?:.*?\S)?)__(?!\w)/g
/** A single * or _ opens a span at the start of a word and closes it at the end of one: snake_case keeps its marks. */
const SINGLE_SPAN = /(^|[^\w*_])([*_])(\S(?:.*?\S)?)\2(?![\w*_])/g
const CODE_TICKS = /`+/g

function plain(line: string): string {
  return line
    .replace(LINK, '$1')
    .replace(HEADING, '')
    .replace(LIST_ITEM, '')
    .replace(QUOTE, '')
    .replace(DOUBLE_SPAN, '$2')
    .replace(UNDERSCORE_SPAN, '$1$2')
    .replace(SINGLE_SPAN, '$1$3')
    .replace(CODE_TICKS, '')
    .trim()
}

/** The first non-empty lines of the note as plain text, leaving out a first heading that repeats the title. */
export function firstLines(markdown: string, title: string, count = TITLE_CARD_LINES): string[] {
  const lines: string[] = []
  let first = true
  for (const raw of markdown.split(/\r?\n/)) {
    if (lines.length === count) break
    if (raw.trim() === '' || raw.trimStart().startsWith('```')) continue
    const text = plain(raw)
    const repeatsTitle = first && text.toLowerCase() === title.trim().toLowerCase()
    first = false
    if (text !== '' && !repeatsTitle) lines.push(text)
  }
  return lines
}

/** A CSS colour (a token's `var()`) as the browser resolves it for the page, which the canvas also reads. */
function resolveColor(value: string): string {
  const probe = document.createElement('span')
  probe.style.color = value
  document.body.append(probe)
  const resolved = getComputedStyle(probe).color
  probe.remove()
  return resolved
}

function fit(ctx: CanvasRenderingContext2D, text: string, width: number): string {
  if (ctx.measureText(text).width <= width) return text
  let end = text.length
  while (end > 0 && ctx.measureText(`${text.slice(0, end)}…`).width > width) end -= 1
  return `${text.slice(0, end)}…`
}

/** The default painter: the card's face, hairline, title and lines, in the page's tokens. */
export const paintTitleCard: CardPainter = (card) => {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(card.width * SCALE))
  canvas.height = Math.max(1, Math.round(card.height * SCALE))
  const ctx = canvas.getContext('2d')
  if (ctx === null) throw new Error('no 2d canvas to draw the note card on')
  ctx.scale(SCALE, SCALE)
  const face = resolveColor(BASALT.card)
  const edge = resolveColor(BASALT.hairline)
  const ink = resolveColor(BASALT.ink)
  const muted = resolveColor(BASALT.inkMuted)
  const family = getComputedStyle(document.body).fontFamily || 'sans-serif'
  const pad = 16
  const radius = 8

  ctx.fillStyle = face
  ctx.strokeStyle = edge
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.roundRect(0.5, 0.5, card.width - 1, card.height - 1, radius)
  ctx.fill()
  ctx.stroke()

  ctx.textBaseline = 'top'
  const inner = card.width - pad * 2
  ctx.fillStyle = ink
  ctx.font = `600 ${BASALT.text.lg}px ${family}`
  ctx.fillText(fit(ctx, card.title, inner), pad, pad)
  ctx.fillStyle = muted
  ctx.font = `400 ${BASALT.text.sm}px ${family}`
  let y = pad + BASALT.text.lg + 12
  for (const line of card.lines) {
    ctx.fillText(fit(ctx, line, inner), pad, y)
    y += BASALT.text.sm + 8
  }
  return canvas.toDataURL('image/png')
}

function imageOf(
  element: ExcalidrawElement,
  painter: CardPainter,
  note: NoteContent | undefined,
  noteId: string,
): { element: ExcalidrawElement; file: BinaryFileData } {
  const dataURL = painter({
    title: note?.title ?? `Note ${noteId}`,
    lines: note === undefined ? [] : firstLines(note.markdown, note.title),
    width: element.width,
    height: element.height,
  })
  const fileId = `note-card-${element.id}`
  return {
    element: {
      ...element,
      type: 'image',
      fileId,
      status: 'saved',
      scale: [1, 1],
      crop: null,
      link: null,
      customData: { noteId },
    } as unknown as ExcalidrawElement,
    file: {
      id: fileId,
      mimeType: 'image/png',
      dataURL,
      created: Date.now(),
    } as unknown as BinaryFileData,
  }
}

/**
 * The scene with each note card replaced by its title card image; the same object when it holds no card.
 * `note` says what the card shows: the notes the page has already read.
 */
export function noteCardsAsImages(
  scene: ExportScene,
  note: (noteId: string) => NoteContent | undefined,
  painter: CardPainter,
): ExportScene {
  const files: BinaryFiles = { ...scene.files }
  let changed = false
  const elements = scene.elements.map((element) => {
    const noteId = noteIdOf(element as { type: string; customData?: Record<string, unknown> })
    if (noteId === undefined || element.isDeleted) return element
    changed = true
    const image = imageOf(element, painter, note(noteId), noteId)
    files[image.file.id] = image.file
    return image.element
  })
  return changed ? { ...scene, elements, files } : scene
}

export interface NoteCardExport {
  /** Reads the notes of these elements' cards, so the transform draws the current text. Await it before exporting. */
  prepare(elements: readonly ExcalidrawElement[]): Promise<void>
  /** Removes the transform. */
  dispose(): void
}

/**
 * Registers the export transform of the note cards (with outcome `rendered` there is nothing to register: the
 * editor's export draws the card). Without a host, a card exports as a title card of its id.
 */
export function registerNoteCardExport(
  host: NoteHost | undefined,
  options: { painter?: CardPainter } = {},
): NoteCardExport {
  if (NOTE_CARD_EXPORT === 'rendered') return { prepare: async () => {}, dispose: () => {} }
  const painter = options.painter ?? paintTitleCard
  const dispose = registerExportTransform((scene) =>
    noteCardsAsImages(
      scene,
      (id) => (host === undefined ? undefined : knownNote(host, id)),
      painter,
    ),
  )
  return {
    dispose,
    async prepare(elements) {
      if (host === undefined) return
      const ids = new Set<string>()
      for (const element of elements) {
        const id = noteIdOf(element as { type: string; customData?: Record<string, unknown> })
        if (id !== undefined && !element.isDeleted) ids.add(id)
      }
      // A note that cannot be read exports as its id, not as a failed export.
      await Promise.allSettled([...ids].map((id) => loadNote(host, id)))
    },
  }
}
