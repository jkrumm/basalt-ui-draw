// The clean look for an existing drawing: straight lines, the normal font and basalt black, or back to hand-drawn.
// A new drawing already has the look its settings name; this is the one action that gives it to a drawing made
// before (the editor's main menu, the CLI's `restyle`, a host's own button). It changes only what the look is made
// of: roughness, the font family of a text and the editor's default stroke colour. Every other colour, width, fill,
// roundness and position stays, but for what a new font forces (a text re-measured, a container grown around it).
// Pure: no DOM and no Node, so a browser, a server and a worker restyle the same way.
import type { DrawingElement, DrawingFile } from './format.js'
import { DEFAULT_STYLE, centreOf, measureText, nextVersion } from './ops.js'

export type Look = 'clean' | 'hand-drawn'

/**
 * What each look sets on an element: the one place the numbers live. The font family ids are the editor's
 * (`FONT_FAMILY.Nunito` and `.Excalifont`); `tests/react/theme.test.tsx` fails if the installed editor numbers them
 * differently.
 */
export const LOOKS = {
  clean: { roughness: 0, fontFamily: 6 },
  'hand-drawn': { roughness: 1, fontFamily: 5 },
} as const satisfies Record<Look, { roughness: number; fontFamily: number }>

/**
 * Basalt black, the stroke of the clean look. The palette of the React part (`drawPalette().stroke`) says the same;
 * the core and the CLI may not import basalt-ui, and `tests/react/theme.test.tsx` fails if the two differ.
 */
// oxlint-disable-next-line basalt/color-literal -- the stroke is a value written into the .excalidraw file, not a UI colour: no basalt-ui gap
export const CLEAN_STROKE = '#18181b'

/** The text families a look replaces: the hand-drawn ones (Virgil, Excalifont) for clean, the normal ones (Helvetica, Nunito) for hand-drawn. Any other family (code, Lilita One) was chosen. */
const REPLACED_FAMILIES: Record<Look, ReadonlySet<unknown>> = {
  clean: new Set([1, 5]),
  'hand-drawn': new Set([2, 6]),
}

/** The space the editor keeps between a bound text and the edge of its container. */
const LABEL_PADDING = 5

export interface RestyleOptions {
  /** The stroke the editor's default stroke becomes in the clean look; basalt black by default. */
  stroke?: string
  /** Returns a number from 0 (included) to 1 (excluded); the source of version nonces. */
  random?: () => number
  /** Epoch milliseconds for `updated`. */
  now?: () => number
}

/** The ids are in element order. A container that grew is also in `touched`, a re-measured text too. */
export interface RestyleCounts {
  /** Every element whose version rose. */
  touched: string[]
  /** The texts whose family changed and which were measured again. */
  remeasured: string[]
  /** The containers that got taller for their text. */
  grown: string[]
}

export interface RestyleElementsResult extends RestyleCounts {
  /** The input, an element that changed replaced by its new copy; the others are the same objects. */
  elements: DrawingElement[]
}

export interface RestyleResult extends RestyleCounts {
  doc: DrawingFile
}

type Fields = Record<string, unknown>

function round2(value: number): number {
  return Math.round(value * 100) / 100 + 0
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

const LINEAR: ReadonlySet<string> = new Set(['arrow', 'line'])

/**
 * Gives the elements the look. Deleted elements are left alone; an element the look changes nothing on is the
 * same object in the result. A second run changes nothing.
 */
export function restyleElements(
  elements: readonly DrawingElement[],
  look: Look,
  options: RestyleOptions = {},
): RestyleElementsResult {
  const { roughness, fontFamily } = LOOKS[look]
  const stroke = options.stroke ?? CLEAN_STROKE
  const random = options.random ?? Math.random
  const now = options.now ?? Date.now
  const byId = new Map(elements.map((element) => [element.id, element]))

  const changes = new Map<string, Fields>()
  const remeasured: string[] = []
  const grown: string[] = []
  const set = (element: DrawingElement, fields: Fields): void => {
    const own = changes.get(element.id) ?? {}
    for (const [key, value] of Object.entries(fields)) {
      // a field the element already has is no change
      if (element[key] === value) delete own[key]
      else own[key] = value
    }
    if (Object.keys(own).length > 0) changes.set(element.id, own)
    else changes.delete(element.id)
  }
  const current = (element: DrawingElement, key: string): unknown =>
    changes.get(element.id)?.[key] ?? element[key]

  // 1. the look itself
  for (const element of elements) {
    if (element.isDeleted) continue
    const fields: Fields = { roughness }
    if (element.type === 'text' && REPLACED_FAMILIES[look].has(element['fontFamily'])) {
      fields['fontFamily'] = fontFamily
    }
    const own = element['strokeColor']
    if (
      look === 'clean' &&
      typeof own === 'string' &&
      own.toLowerCase() === DEFAULT_STYLE.strokeColor
    ) {
      fields['strokeColor'] = stroke
    }
    set(element, fields)
  }

  // 2. a text in a new family is measured again, and its container keeps it
  for (const element of elements) {
    if (element.isDeleted || element.type !== 'text') continue
    if (changes.get(element.id)?.['fontFamily'] === undefined) continue
    remeasured.push(element.id)
    const text = typeof element['text'] === 'string' ? element['text'] : ''
    const size = measureText(
      text,
      numberOr(element['fontSize'], 20),
      numberOr(element['lineHeight'], 1.25),
    )
    const containerId = element['containerId']
    const container = typeof containerId === 'string' ? byId.get(containerId) : undefined
    // a text the user sized by hand (autoResize false) keeps its width; only its height follows the font
    const fixedWidth = element['autoResize'] === false
    if (container === undefined || container.isDeleted) {
      // a free text keeps its top-left corner
      set(
        element,
        fixedWidth
          ? { height: Math.max(numberOr(current(element, 'height'), element.height), size.height) }
          : size,
      )
      continue
    }
    const roomWide = container.width - 2 * LABEL_PADDING
    const width = fixedWidth
      ? numberOr(element['width'], size.width)
      : roomWide > 0
        ? Math.min(size.width, roomWide)
        : size.width
    let box = container
    if (!LINEAR.has(container.type)) {
      const needed = round2(size.height + 2 * LABEL_PADDING)
      if (numberOr(current(container, 'height'), container.height) < needed) {
        set(container, { height: needed })
        grown.push(container.id)
      }
      box = { ...container, height: numberOr(current(container, 'height'), container.height) }
    }
    const [cx, cy] = centreOf(box)
    set(element, {
      width,
      height: size.height,
      x: round2(cx - width / 2),
      y: round2(cy - size.height / 2),
    })
  }

  // 3. every element a change reached gets the next version, as the operations do
  const touched: string[] = []
  const result = elements.map((element) => {
    const own = changes.get(element.id)
    if (own === undefined) return element
    touched.push(element.id)
    return {
      ...element,
      ...own,
      ...nextVersion(element.version, random, now),
    }
  })
  return { elements: result, touched, remeasured, grown }
}

/** `restyleElements` over a file; the file itself is returned when nothing changed. */
export function restyle(doc: DrawingFile, look: Look, options: RestyleOptions = {}): RestyleResult {
  const { elements, ...counts } = restyleElements(doc.elements, look, options)
  return { doc: counts.touched.length === 0 ? doc : { ...doc, elements }, ...counts }
}
