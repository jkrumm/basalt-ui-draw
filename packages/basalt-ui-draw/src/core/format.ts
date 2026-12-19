// The .excalidraw file format (version 2): what a valid file is, in one place every writer shares.
// Pure: no DOM and no Node, so a browser, a server and a worker all validate and serialise the same way.

/** The nine fields every element carries; every other key is kept as `unknown` so a round trip loses nothing. */
export interface DrawingElement {
  id: string
  type: string
  x: number
  y: number
  width: number
  height: number
  version: number
  versionNonce: number
  isDeleted: boolean
  [key: string]: unknown
}

/** One entry of `files`: an embedded image, keyed by its file id. */
export interface DrawingFileEntry {
  mimeType: string
  id: string
  dataURL: string
  created: number
  [key: string]: unknown
}

/** A `.excalidraw` file. Key order is the serialised order. */
export interface DrawingFile {
  type: 'excalidraw'
  version: 2
  source?: string
  elements: DrawingElement[]
  appState?: Record<string, unknown>
  files?: Record<string, DrawingFileEntry>
}

/** `path` locates the fault (`elements[2].containerId`); an empty path is the whole file. */
export interface DrawingProblem {
  path: string
  message: string
}

export type ParseResult = { ok: true; doc: DrawingFile } | { ok: false; problems: DrawingProblem[] }

/** 5 MiB of serialised JSON: the largest drawing a store takes (images are data URLs inside it). */
export const MAX_DRAWING_BYTES = 5_242_880

const REQUIRED_NUMBERS = ['x', 'y', 'width', 'height', 'version', 'versionNonce'] as const

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function describe(value: unknown): string {
  return JSON.stringify(value) ?? String(value)
}

function validateElement(
  element: unknown,
  path: string,
  ids: ReadonlySet<string>,
  problems: DrawingProblem[],
): void {
  const add = (sub: string, message: string): void => {
    problems.push({ path: sub === '' ? path : `${path}.${sub}`, message })
  }
  if (!isObject(element)) {
    add('', 'an element must be an object')
    return
  }
  if (typeof element['id'] !== 'string' || element['id'] === '') {
    add('id', 'id must be a non-empty string')
  }
  if (typeof element['type'] !== 'string' || element['type'] === '') {
    add('type', 'type must be a non-empty string')
  }
  for (const key of REQUIRED_NUMBERS) {
    if (typeof element[key] !== 'number' || !Number.isFinite(element[key])) {
      add(key, `${key} must be a number`)
    }
  }
  if (typeof element['isDeleted'] !== 'boolean') add('isDeleted', 'isDeleted must be a boolean')

  if (element['type'] === 'text' && typeof element['text'] !== 'string') {
    add('text', 'a text element needs a string text')
  }
  if (element['type'] === 'arrow' || element['type'] === 'line') {
    const points = element['points']
    const ok =
      Array.isArray(points) &&
      points.length >= 2 &&
      points.every(
        (point) =>
          Array.isArray(point) && point.length === 2 && point.every((n) => typeof n === 'number'),
      )
    if (!ok) add('points', `${String(element['type'])} needs points: at least two [x, y] pairs`)
  }

  const reference = (sub: string, value: unknown): void => {
    if (typeof value !== 'string') add(sub, 'a reference must be an element id')
    else if (!ids.has(value)) add(sub, `no element has the id ${describe(value)}`)
  }
  for (const key of ['containerId', 'frameId'] as const) {
    const value = element[key]
    if (value !== undefined && value !== null) reference(key, value)
  }
  const bound = element['boundElements']
  if (bound !== undefined && bound !== null) {
    if (!Array.isArray(bound)) add('boundElements', 'boundElements must be an array')
    else {
      bound.forEach((entry: unknown, index) => {
        if (!isObject(entry)) add(`boundElements[${index}]`, 'a bound element must be an object')
        else reference(`boundElements[${index}].id`, entry['id'])
      })
    }
  }
  for (const key of ['startBinding', 'endBinding'] as const) {
    const binding = element[key]
    if (binding === undefined || binding === null) continue
    if (!isObject(binding)) add(key, `${key} must be an object or null`)
    else reference(`${key}.elementId`, binding['elementId'])
  }
}

/** Every problem of a parsed value against the version 2 file shape; an empty array is a valid file. */
export function validateDrawing(value: unknown): DrawingProblem[] {
  if (!isObject(value)) return [{ path: '', message: 'a drawing must be a JSON object' }]
  const problems: DrawingProblem[] = []
  if (value['type'] !== 'excalidraw') {
    problems.push({
      path: 'type',
      message: `type must be "excalidraw", got ${describe(value['type'])}`,
    })
  }
  if (value['version'] !== 2) {
    problems.push({
      path: 'version',
      message: `version must be 2, got ${describe(value['version'])}`,
    })
  }
  if (value['source'] !== undefined && typeof value['source'] !== 'string') {
    problems.push({ path: 'source', message: 'source must be a string' })
  }
  for (const key of ['appState', 'files'] as const) {
    if (value[key] !== undefined && !isObject(value[key])) {
      problems.push({ path: key, message: `${key} must be an object` })
    }
  }
  const elements = value['elements']
  if (!Array.isArray(elements)) {
    problems.push({ path: 'elements', message: 'elements must be an array' })
    return problems
  }

  const ids = new Set<string>()
  elements.forEach((element: unknown, index) => {
    if (!isObject(element) || typeof element['id'] !== 'string' || element['id'] === '') return
    if (ids.has(element['id'])) {
      problems.push({
        path: `elements[${index}].id`,
        message: `the id ${describe(element['id'])} is used twice`,
      })
    }
    ids.add(element['id'])
  })
  elements.forEach((element: unknown, index) => {
    validateElement(element, `elements[${index}]`, ids, problems)
  })
  return problems
}

/** Parse and validate the text of a `.excalidraw` file; invalid JSON is one problem. */
export function parseDrawing(text: string): ParseResult {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return { ok: false, problems: [{ path: '', message: `invalid JSON: ${reason}` }] }
  }
  const problems = validateDrawing(value)
  if (problems.length > 0) return { ok: false, problems }
  return { ok: true, doc: value as DrawingFile }
}

/** Two-space JSON in the keys' own order with one final newline: parse then serialise changes no byte. */
export function serialiseDrawing(doc: DrawingFile): string {
  return `${JSON.stringify(doc, null, 2)}\n`
}
