// The seven patch operations that change a drawing: add, update, delete, connect, label, move, group.
// Every writer (a script, an agent, the CLI, a server) goes through applyOps, so every change is valid and
// mergeable: each element an operation touches gets version + 1 and a new versionNonce, which is what the
// canvas's merge (reconcileElements keeps the copy with the higher version) needs to accept the edit.
// Pure: no DOM and no Node, so a browser, a server and a worker apply the same operations the same way.
import { validateDrawing } from './format.js'
import type { DrawingElement, DrawingFile } from './format.js'

/** Overrides of the default style; a key is a look field (`strokeColor`, `fontSize`, `roundness`, ...), never a structural one (box, bindings, points, text): those are refused. */
export type DrawingStyle = Readonly<Record<string, unknown>>

export type AddType = 'rectangle' | 'ellipse' | 'diamond' | 'text' | 'line' | 'arrow' | 'frame'

export interface AddOp {
  op: 'add'
  type: AddType
  id?: string
  x: number
  y: number
  width?: number
  height?: number
  /** A shape's or arrow's label, a frame's name, or the content of a text element. */
  text?: string
  style?: DrawingStyle
}

export interface UpdateOp {
  op: 'update'
  id: string
  /** Any element field except id, type, version and versionNonce. */
  set: Readonly<Record<string, unknown>>
}

export interface DeleteOp {
  op: 'delete'
  id: string
}

export interface ConnectOp {
  op: 'connect'
  from: string
  to: string
  label?: string
  id?: string
  style?: DrawingStyle
}

export interface LabelOp {
  op: 'label'
  id: string
  /** The empty string removes the label. */
  text: string
}

export interface MoveOp {
  op: 'move'
  ids: readonly string[]
  dx: number
  dy: number
}

export interface GroupOp {
  op: 'group'
  ids: readonly string[]
  groupId?: string
}

export type DrawingOp = AddOp | UpdateOp | DeleteOp | ConnectOp | LabelOp | MoveOp | GroupOp

export interface ApplyOptions {
  /** Id generator; a clash with an existing id is regenerated. */
  ids?: () => string
  /** Returns a number from 0 (included) to 1 (excluded); the source of ids, seeds and nonces. */
  random?: () => number
  /** Epoch milliseconds for `updated`. */
  now?: () => number
  /** Overrides of `DEFAULT_STYLE` for every element this call adds. */
  style?: DrawingStyle
}

/** `index` is the position of the failing operation; -1 is a fault of `options` or of the result as a whole. */
export interface OpError {
  index: number
  message: string
  /** Set when the operation is well formed but names an element the drawing does not have. */
  missing?: true
}

/** `changed` lists the id of every element added, changed or tombstoned, in the order first touched. */
export type ApplyResult =
  | { ok: true; doc: DrawingFile; changed: string[] }
  | { ok: false; errors: OpError[] }

/** What a new element looks like unless a style says otherwise: clean lines, a normal font. */
export const DEFAULT_STYLE = {
  // oxlint-disable-next-line basalt/color-literal -- the default stroke is a value written into the .excalidraw file, not a UI colour: no basalt-ui gap
  strokeColor: '#1e1e1e',
  backgroundColor: 'transparent',
  fillStyle: 'solid',
  strokeWidth: 2,
  strokeStyle: 'solid',
  roughness: 0,
  opacity: 100,
  fontSize: 20,
  fontFamily: 2,
  textAlign: 'center',
  verticalAlign: 'middle',
  lineHeight: 1.25,
} as const satisfies DrawingStyle

type Point = readonly [number, number]
type Fields = Record<string, unknown>

const SHAPES: ReadonlySet<string> = new Set(['rectangle', 'ellipse', 'diamond'])
const ADD_TYPES: ReadonlySet<string> = new Set([...SHAPES, 'text', 'line', 'arrow', 'frame'])
/** What an arrow may bind to; a text and a line cannot be bound. */
const BINDABLE: ReadonlySet<string> = new Set([...SHAPES, 'frame', 'image', 'embeddable', 'iframe'])
/** What may carry a bound text. */
const LABELABLE: ReadonlySet<string> = new Set([...SHAPES, 'arrow'])
const IMMUTABLE: ReadonlySet<string> = new Set(['id', 'type', 'version', 'versionNonce'])
const BASE_KEYS = [
  'strokeColor',
  'backgroundColor',
  'fillStyle',
  'strokeWidth',
  'strokeStyle',
  'roughness',
  'opacity',
] as const
const TEXT_KEYS = ['fontSize', 'fontFamily', 'textAlign', 'verticalAlign', 'lineHeight'] as const
const HEAD_KEYS = ['startArrowhead', 'endArrowhead'] as const
const KNOWN_STYLE_KEYS: ReadonlySet<string> = new Set([...BASE_KEYS, ...TEXT_KEYS, ...HEAD_KEYS])
/** What a label takes from the style: the stroke, never the fill. */
const LABEL_KEYS = [
  'strokeColor',
  'strokeWidth',
  'strokeStyle',
  'roughness',
  'opacity',
  ...TEXT_KEYS,
] as const

const LABEL_WAY = 'use the label operation'
const TEXT_WAY = 'add a text element'
const FRAME_WAY = 'use set.name'
const GAP = 8
const CHAR_WIDTH = 0.6
const MAX_INT = 2147483647
const ID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'
const ID_LENGTH = 21
const MAX_ID_TRIES = 1000
/** The digits of a fractional index in sort order: the editor's base-62 keys, which compare as plain strings. */
const INDEX_DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function clone<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item: unknown) => clone(item)) as T
  if (isRecord(value)) {
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) out[key] = clone(item)
    return out as T
  }
  return value
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((item, i) => deepEqual(item, b[i]))
  }
  if (isRecord(a) && isRecord(b)) {
    const keys = Object.keys(a)
    return keys.length === Object.keys(b).length && keys.every((key) => deepEqual(a[key], b[key]))
  }
  return false
}

/** Two decimals, and never -0: arrow geometry stays readable and a test compares it with toEqual. */
function round2(value: number): number {
  return Math.round(value * 100) / 100 + 0
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function pick(source: Fields, keys: readonly string[]): Fields {
  const out: Fields = {}
  for (const key of keys) if (source[key] !== undefined) out[key] = source[key]
  return out
}

/** The fields of a style no known group claims (`roundness`, `locked`, ...): they go on a shape or text as given. */
function extras(style: Fields): Fields {
  const out: Fields = {}
  for (const [key, value] of Object.entries(style)) {
    if (!KNOWN_STYLE_KEYS.has(key) && !IMMUTABLE.has(key)) out[key] = value
  }
  return out
}

// ---- validation: every operation is checked before any is applied ----

const NUMBER_FIELDS: ReadonlySet<string> = new Set([
  'x',
  'y',
  'width',
  'height',
  'angle',
  'strokeWidth',
  'roughness',
  'opacity',
  'seed',
  'updated',
  'fontSize',
  'fontFamily',
  'lineHeight',
])
const BOOLEAN_FIELDS: ReadonlySet<string> = new Set(['isDeleted', 'locked', 'autoResize'])
const STRING_FIELDS: ReadonlySet<string> = new Set([
  'strokeColor',
  'backgroundColor',
  'fillStyle',
  'strokeStyle',
  'textAlign',
  'verticalAlign',
  'text',
  'originalText',
])

/** What is wrong with a value for an element field, by the rules validateDrawing holds a file to. */
function fieldProblems(
  key: string,
  value: unknown,
  refersToElement: (id: unknown) => boolean,
): string[] {
  if (NUMBER_FIELDS.has(key)) {
    return typeof value === 'number' && Number.isFinite(value) ? [] : ['must be a number']
  }
  if (BOOLEAN_FIELDS.has(key)) return typeof value === 'boolean' ? [] : ['must be a boolean']
  if (STRING_FIELDS.has(key)) return typeof value === 'string' ? [] : ['must be a string']
  if (key === 'frameId' || key === 'containerId') {
    return value === null || refersToElement(value) ? [] : ['must be null or the id of an element']
  }
  if (key === 'groupIds') {
    return Array.isArray(value) && value.every((id) => typeof id === 'string')
      ? []
      : ['must be an array of group ids']
  }
  if (key === 'boundElements') {
    const ok =
      value === null ||
      (Array.isArray(value) &&
        value.every(
          (entry) =>
            isRecord(entry) && refersToElement(entry['id']) && typeof entry['type'] === 'string',
        ))
    return ok ? [] : ['must be null or an array of { id, type } naming elements']
  }
  if (key === 'startBinding' || key === 'endBinding') {
    const ok = value === null || (isRecord(value) && refersToElement(value['elementId']))
    return ok ? [] : ['must be null or an object whose elementId names an element']
  }
  if (key === 'points') {
    const ok =
      Array.isArray(value) &&
      value.length >= 2 &&
      value.every(
        (p) => Array.isArray(p) && p.length === 2 && p.every((v) => typeof v === 'number'),
      )
    return ok ? [] : ['must be at least two [x, y] pairs']
  }
  if (key === 'roundness') {
    return value === null || (isRecord(value) && typeof value['type'] === 'number')
      ? []
      : ['must be null or an object with a numeric type']
  }
  if (key === 'link')
    return value === null || typeof value === 'string' ? [] : ['must be null or a string']
  if (key === 'startArrowhead' || key === 'endArrowhead') {
    return value === null || typeof value === 'string' ? [] : ['must be null or a string']
  }
  return []
}

/** Fields that belong to an element's structure, never to its look: a style cannot set them. */
const STRUCTURAL_FIELDS: ReadonlySet<string> = new Set([
  'id',
  'type',
  'x',
  'y',
  'width',
  'height',
  'version',
  'versionNonce',
  'seed',
  'index',
  'isDeleted',
  'updated',
  'groupIds',
  'frameId',
  'boundElements',
  'containerId',
  'points',
  'startBinding',
  'endBinding',
  'lastCommittedPoint',
  'text',
  'originalText',
  'autoResize',
  'name',
  'elbowed',
])

/** What is wrong with a style: a structural field, or a value of the wrong type. */
function styleProblems(style: Fields): string[] {
  const problems: string[] = []
  for (const [key, value] of Object.entries(style)) {
    if (STRUCTURAL_FIELDS.has(key)) problems.push(key + ' cannot be set by a style')
    else
      for (const problem of fieldProblems(key, value, () => false))
        problems.push(key + ' ' + problem)
  }
  return problems
}

function validate(doc: DrawingFile, ops: unknown): OpError[] {
  if (!Array.isArray(ops)) return [{ index: 0, message: 'operations must be an array' }]
  const errors: OpError[] = []
  const used = new Set<string>()
  const alive = new Map<string, string>()
  for (const element of doc.elements) {
    used.add(element.id)
    if (!element.isDeleted) alive.set(element.id, element.type)
  }

  ops.forEach((raw: unknown, index) => {
    const fail = (message: string): void => {
      errors.push({ index, message })
    }
    if (!isRecord(raw)) return fail('an operation must be an object')

    const number = (key: string, optional = false): void => {
      const value = raw[key]
      if (value === undefined && optional) return
      if (typeof value !== 'number' || !Number.isFinite(value)) fail(key + ' must be a number')
    }
    const text = (key: string, optional = false): void => {
      const value = raw[key]
      if (value === undefined && optional) return
      if (typeof value !== 'string') fail(key + ' must be a string')
    }
    const style = (): void => {
      const value = raw['style']
      if (value === undefined) return
      if (!isRecord(value)) return fail('style must be an object')
      for (const problem of styleProblems(value)) fail('style.' + problem)
    }
    /** The type of the live element an id names, or undefined after reporting why not. */
    const ref = (key: string, value: unknown): string | undefined => {
      if (typeof value !== 'string' || value === '') {
        fail(key + ' must be an element id')
        return undefined
      }
      const type = alive.get(value)
      if (type === undefined) {
        const message = key + ': no element has the id ' + JSON.stringify(value)
        errors.push({ index, message, missing: true })
      }
      return type
    }
    const refs = (key: string): void => {
      const value = raw[key]
      if (!Array.isArray(value) || value.length === 0)
        return fail(key + ' must be a non-empty array of ids')
      value.forEach((id: unknown, position) => ref(key + '[' + position + ']', id))
    }
    /** A custom id for a new element: free, and from then on taken. */
    const fresh = (type: string): void => {
      const id = raw['id']
      if (id === undefined) return
      if (typeof id !== 'string' || id === '') return fail('id must be a non-empty string')
      if (used.has(id)) return fail('the id ' + JSON.stringify(id) + ' is already used')
      used.add(id)
      alive.set(id, type)
    }

    switch (raw['op']) {
      case 'add': {
        const type = raw['type']
        if (typeof type !== 'string' || !ADD_TYPES.has(type)) {
          fail('unknown type ' + JSON.stringify(type) + '; use ' + [...ADD_TYPES].join(', '))
          break
        }
        number('x')
        number('y')
        number('width', true)
        number('height', true)
        style()
        if (type === 'text') text('text')
        else text('text', true)
        if (type === 'line' && raw['text'] !== undefined) fail('a line cannot carry text')
        fresh(type)
        break
      }
      case 'update': {
        ref('id', raw['id'])
        const set = raw['set']
        if (!isRecord(set)) fail('set must be an object')
        else {
          for (const [key, value] of Object.entries(set)) {
            if (IMMUTABLE.has(key)) fail('set cannot change ' + key)
            else
              for (const problem of fieldProblems(
                key,
                value,
                (id) => typeof id === 'string' && used.has(id),
              ))
                fail('set.' + key + ' ' + problem)
          }
        }
        break
      }
      case 'delete': {
        const id = raw['id']
        if (ref('id', id) !== undefined) alive.delete(id as string)
        break
      }
      case 'connect': {
        const { from, to } = raw
        const ends = [
          [`from`, ref(`from`, from)],
          [`to`, ref(`to`, to)],
        ] as const
        for (const [name, type] of ends) {
          if (type !== undefined && !BINDABLE.has(type)) {
            fail(
              name +
                ' is a ' +
                type +
                ', which cannot be bound; connect a rectangle, ellipse or diamond',
            )
          }
        }
        if (typeof from === 'string' && from === to) fail('both ends are the same element')
        text('label', true)
        style()
        fresh('arrow')
        break
      }
      case 'label': {
        const type = ref('id', raw['id'])
        if (type !== undefined && !LABELABLE.has(type)) {
          fail('a ' + type + ' cannot carry a label; label a rectangle, ellipse, diamond or arrow')
        }
        text('text')
        break
      }
      case 'move': {
        refs('ids')
        number('dx')
        number('dy')
        break
      }
      case 'group': {
        refs('ids')
        if (
          raw['groupId'] !== undefined &&
          (typeof raw['groupId'] !== 'string' || raw['groupId'] === '')
        ) {
          fail('groupId must be a non-empty string')
        }
        break
      }
      default:
        fail(
          'unknown op ' +
            JSON.stringify(raw['op']) +
            '; use add, update, delete, connect, label, move or group',
        )
    }
  })
  return errors
}

// ---- the run: a copy of the document and the bookkeeping of one applyOps call ----

class OpFailure extends Error {
  readonly missing: boolean

  constructor(message: string, missing = false) {
    super(message)
    this.missing = missing
  }
}

interface Run {
  elements: DrawingElement[]
  /** The greatest index the drawing holds, deleted elements included: a new element sorts after it. */
  latest: string | undefined
  byId: Map<string, DrawingElement>
  /** Every id an operation added or changed, in the order first touched. */
  changed: Set<string>
  /** Every id a tombstone of this call covers, a bound label a delete cascades to included. */
  deleted: Set<string>
  /** The ids already bumped by the operation in progress: one operation bumps an element once. */
  touched: Set<string>
  /** The ids whose box or frame an operation set or moved: `leaveFrames` judges them after the last one. */
  placed: Set<string>
  ids: () => string
  random: () => number
  now: () => number
  style: DrawingStyle
}

function nonceOf(random: () => number): number {
  return Math.min(MAX_INT, 1 + Math.floor(random() * MAX_INT))
}

function randomInt(run: Run): number {
  return nonceOf(run.random)
}

/**
 * What an element gets when it changes: the next version, a new versionNonce and the time. The canvas merge keeps the
 * copy with the higher version, so the operations, `restyle` and a revert of it take it from here.
 */
export function nextVersion(
  version: number,
  random: () => number = Math.random,
  now: () => number = Date.now,
): { version: number; versionNonce: number; updated: number } {
  return { version: version + 1, versionNonce: nonceOf(random), updated: now() }
}

function generateId(run: Run): string {
  let id = ''
  for (let i = 0; i < ID_LENGTH; i += 1) {
    id += ID_ALPHABET.charAt(Math.floor(run.random() * ID_ALPHABET.length))
  }
  return id
}

function freshId(run: Run): string {
  for (let tries = 0; tries < MAX_ID_TRIES; tries += 1) {
    const id = run.ids()
    if (!run.byId.has(id)) return id
  }
  throw new OpFailure('the id generator keeps returning ids that are already used')
}

function need(run: Run, id: string): DrawingElement {
  const element = run.byId.get(id)
  if (element === undefined || element.isDeleted) {
    throw new OpFailure('no element has the id ' + JSON.stringify(id), true)
  }
  return element
}

function bump(run: Run, element: DrawingElement): void {
  if (run.touched.has(element.id)) return
  run.touched.add(element.id)
  run.changed.add(element.id)
  Object.assign(element, nextVersion(element.version, run.random, run.now))
}

/** Sets the fields whose values differ; bumps once if any did. Returns whether anything changed. */
function assign(run: Run, element: DrawingElement, fields: Fields): boolean {
  let dirty = false
  for (const [key, value] of Object.entries(fields)) {
    if (deepEqual(element[key], value)) continue
    element[key] = clone(value)
    dirty = true
  }
  if (dirty) bump(run, element)
  return dirty
}

/**
 * The integer part of a positive fractional index: its head `a`..`z` gives its length (`a` is two characters,
 * `b` three) and its digits follow. Undefined for any other key.
 */
function integerPart(index: string): string | undefined {
  const length = index.charCodeAt(0) - 'a'.charCodeAt(0) + 2
  if (length < 2 || length > 27 || index.length < length) return undefined
  const digits = index.slice(1, length)
  return [...digits].every((digit) => INDEX_DIGITS.includes(digit))
    ? index.slice(0, length)
    : undefined
}

/** The next integer: its last digit goes up one step, and a carry past the last digit adds one to the head. */
function nextInteger(integer: string): string {
  const digits = integer.slice(1).split('')
  for (let at = digits.length - 1; at >= 0; at -= 1) {
    const digit = INDEX_DIGITS.indexOf(digits[at] ?? '')
    if (digit < INDEX_DIGITS.length - 1) {
      digits[at] = INDEX_DIGITS.charAt(digit + 1)
      return integer.charAt(0) + digits.join('')
    }
    digits[at] = '0'
  }
  return String.fromCharCode(integer.charCodeAt(0) + 1) + '0'.repeat(digits.length + 1)
}

/** The index after `latest`: an integer sorts above every fraction of the integer it grows from. */
function indexAfter(latest: string | undefined): string {
  const integer = latest === undefined ? undefined : integerPart(latest)
  return integer === undefined ? 'a0' : nextInteger(integer)
}

/** The greatest well-formed index of a drawing, or undefined when it has none. */
function latestIndex(elements: readonly DrawingElement[]): string | undefined {
  let latest: string | undefined
  for (const element of elements) {
    const index = element['index']
    if (typeof index !== 'string' || integerPart(index) === undefined) continue
    if (latest === undefined || index > latest) latest = index
  }
  return latest
}

/** Keeps an element in the run, with the index the editor sorts it by: after every index already there. */
function register(run: Run, element: DrawingElement): DrawingElement {
  const index = indexAfter(run.latest)
  element['index'] = index
  run.latest = index
  run.elements.push(element)
  run.byId.set(element.id, element)
  run.touched.add(element.id)
  run.changed.add(element.id)
  return element
}

// ---- reading elements ----

interface Bound {
  id: string
  type: string
}

function boundList(element: DrawingElement): Bound[] {
  const value = element['boundElements']
  return Array.isArray(value) ? (value as Bound[]) : []
}

function pointsOf(element: DrawingElement): Point[] {
  const value = element['points']
  return Array.isArray(value) ? (value as Point[]) : []
}

function labelOf(run: Run, element: DrawingElement): DrawingElement | undefined {
  for (const bound of boundList(element)) {
    if (bound.type !== 'text') continue
    const label = run.byId.get(bound.id)
    if (label !== undefined && !label.isDeleted) return label
  }
  return undefined
}

function bindingId(binding: unknown): string | undefined {
  return isRecord(binding) && typeof binding['elementId'] === 'string'
    ? binding['elementId']
    : undefined
}

function boundShape(run: Run, binding: unknown): DrawingElement | undefined {
  const id = bindingId(binding)
  const shape = id === undefined ? undefined : run.byId.get(id)
  return shape === undefined || shape.isDeleted ? undefined : shape
}

/** The middle of an element's box; for an arrow, of its path. */
export function centreOf(element: DrawingElement): Point {
  const points = pointsOf(element)
  if (points.length === 0) return [element.x + element.width / 2, element.y + element.height / 2]
  const xs = points.map((p) => p[0])
  const ys = points.map((p) => p[1])
  return [
    element.x + (Math.min(...xs) + Math.max(...xs)) / 2,
    element.y + (Math.min(...ys) + Math.max(...ys)) / 2,
  ]
}

// ---- styles and text ----

function resolveStyle(run: Run, style: DrawingStyle | undefined): Fields {
  return { ...DEFAULT_STYLE, ...run.style, ...style }
}

/** The East Asian characters a font draws as wide as they are high. Emoji are not listed. */
const WIDE_CHAR =
  /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1b000}-\u{1b2ff}\u{1f200}-\u{1f2ff}\u{20000}-\u{3fffd}]/u

/** A wide character is 1 em; every other code unit CHAR_WIDTH of one. */
function lineWidth(line: string, fontSize: number): number {
  let narrow = 0
  let wide = 0
  for (const char of line) {
    if (WIDE_CHAR.test(char)) wide += 1
    else narrow += char.length
  }
  return narrow * fontSize * CHAR_WIDTH + wide * fontSize
}

/** The text size is estimated; the engine measures it again when it loads the file. Also what `restyle` measures a text with. */
export function measureText(
  text: string,
  fontSize: number,
  lineHeight: number,
): { width: number; height: number } {
  const lines = text.split('\n')
  return {
    width: round2(Math.max(...lines.map((line) => lineWidth(line, fontSize)))),
    height: round2(lines.length * fontSize * lineHeight),
  }
}

/** Breaks each line at a space where it can, so that none measures wider than `width`; a longer word is cut. */
function wrapText(text: string, width: number, fontSize: number): string {
  const fits = (line: string): boolean => measureText(line, fontSize, 1).width <= width
  const lines: string[] = []
  for (const paragraph of text.split('\n')) {
    let line: string | undefined
    for (let word of paragraph.split(' ')) {
      const joined: string = line === undefined ? word : line + ' ' + word
      if (fits(joined)) {
        line = joined
        continue
      }
      if (line !== undefined) lines.push(line)
      // by character, so that a surrogate pair is never cut in two
      const chars = Array.from(word)
      while (chars.length > 1 && !fits(word)) {
        let end = 1
        while (fits(chars.slice(0, end + 1).join(''))) end += 1
        lines.push(chars.splice(0, end).join(''))
        word = chars.join('')
      }
      line = word
    }
    lines.push(line ?? '')
  }
  return lines.join('\n')
}

function baseElement(
  run: Run,
  type: string,
  id: string,
  box: { x: number; y: number; width: number; height: number },
  fields: Fields,
  more: Fields,
): DrawingElement {
  return {
    id,
    type,
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    angle: 0,
    ...pick(fields, BASE_KEYS),
    groupIds: [],
    frameId: null,
    index: null,
    roundness: null,
    seed: randomInt(run),
    version: 1,
    versionNonce: randomInt(run),
    isDeleted: false,
    boundElements: null,
    updated: run.now(),
    link: null,
    locked: false,
    ...more,
  }
}

function textElement(
  run: Run,
  input: {
    id: string
    text: string
    style: Fields
    x?: number
    y?: number
    container?: DrawingElement
  },
): DrawingElement {
  const { id, text, style, container } = input
  const size = measureText(
    text,
    numberOr(style['fontSize'], 20),
    numberOr(style['lineHeight'], 1.25),
  )
  const [cx, cy] = container === undefined ? [0, 0] : centreOf(container)
  const x = container === undefined ? (input.x ?? 0) : round2(cx - size.width / 2)
  const y = container === undefined ? (input.y ?? 0) : round2(cy - size.height / 2)
  const isLabel = container !== undefined
  return baseElement(run, 'text', id, { x, y, ...size }, style, {
    ...(isLabel ? {} : extras(style)),
    ...pick(style, TEXT_KEYS),
    text,
    containerId: container?.id ?? null,
    originalText: text,
    autoResize: true,
  })
}

/** Creates a bound text on a shape or arrow, centred on it. */
function addLabel(
  run: Run,
  container: DrawingElement,
  text: string,
  style: Fields,
): DrawingElement {
  const made = textElement(run, {
    id: freshId(run),
    text,
    style: pick(style, LABEL_KEYS),
    container,
  })
  // A label is in the frame and the groups of its shape, or it is clipped and left behind apart from it.
  const label = register(run, {
    ...made,
    frameId: container['frameId'] ?? null,
    groupIds: clone(container['groupIds'] ?? []),
  })
  assign(run, container, {
    boundElements: [...boundList(container), { id: label.id, type: 'text' }],
  })
  return label
}

/** Puts a bound text back in the middle of its container. */
function placeLabel(run: Run, label: DrawingElement, container: DrawingElement): void {
  const [cx, cy] = centreOf(container)
  assign(run, label, { x: round2(cx - label.width / 2), y: round2(cy - label.height / 2) })
}

/**
 * The text and box of a text element given new text. A width the user chose (autoResize false) stays; the editor
 * does not wrap on load and cuts what is wider, so the lines break here.
 */
function retextFields(element: Fields, text: string): Fields {
  const fontSize = numberOr(element['fontSize'], 20)
  const lineHeight = numberOr(element['lineHeight'], 1.25)
  if (element['autoResize'] !== false) return { text, ...measureText(text, fontSize, lineHeight) }
  const width = numberOr(element['width'], 0)
  const wrapped = wrapText(text, width, fontSize)
  const { height } = measureText(wrapped, fontSize, lineHeight)
  // A label is as high as its lines, or it sits above the middle; a free text keeps a height given to it.
  const bound = typeof element['containerId'] === 'string'
  const kept = bound ? 0 : numberOr(element['height'], 0)
  return { text: wrapped, width, height: Math.max(kept, height) }
}

function retext(run: Run, label: DrawingElement, text: string): void {
  assign(run, label, { ...retextFields(label, text), originalText: text })
}

function tombstone(run: Run, element: DrawingElement): void {
  if (element.isDeleted) return
  element.isDeleted = true
  run.deleted.add(element.id)
  bump(run, element)
}

// ---- arrows ----

/** How far from a shape's centre its outline lies along the unit direction (ux, uy). */
function reach(
  type: string,
  halfWidth: number,
  halfHeight: number,
  ux: number,
  uy: number,
): number {
  if (halfWidth <= 0 || halfHeight <= 0) return 0
  if (type === 'ellipse') return 1 / Math.hypot(ux / halfWidth, uy / halfHeight)
  if (type === 'diamond') return 1 / (Math.abs(ux) / halfWidth + Math.abs(uy) / halfHeight)
  return Math.min(halfWidth / Math.abs(ux), halfHeight / Math.abs(uy))
}

/** Where the line from a shape's centre toward a point leaves the shape, moved `inset` outward. */
function edge(shape: DrawingElement, toward: Point, inset: number = GAP): Point {
  const [cx, cy] = centreOf(shape)
  const length = Math.hypot(toward[0] - cx, toward[1] - cy)
  const [ux, uy] = length === 0 ? [1, 0] : [(toward[0] - cx) / length, (toward[1] - cy) / length]
  const distance = reach(shape.type, shape.width / 2, shape.height / 2, ux, uy) + inset
  return [round2(cx + distance * (ux ?? 1)), round2(cy + distance * (uy ?? 0))]
}

/**
 * The clear space between two outlines along their centre line; negative when they overlap,
 * Infinity when the centres coincide (there is no direction to measure).
 */
function clearSpace(from: DrawingElement, to: DrawingElement): number {
  const [fx, fy] = centreOf(from)
  const [tx, ty] = centreOf(to)
  const length = Math.hypot(tx - fx, ty - fy)
  if (length === 0) return Infinity
  const ux = (tx - fx) / length
  const uy = (ty - fy) / length
  return (
    length -
    reach(from.type, from.width / 2, from.height / 2, ux, uy) -
    reach(to.type, to.width / 2, to.height / 2, -ux, -uy)
  )
}

/**
 * The inset each end of an arrow between two shapes keeps. GAP, unless the clear space between
 * their outlines is under 2 * GAP: then each end keeps a quarter of it, so the arrow still runs
 * from the source's side to the target's. Overlapping shapes keep no inset.
 */
function insets(from: DrawingElement, to: DrawingElement): [number, number] {
  const clear = clearSpace(from, to)
  if (clear >= 2 * GAP) return [GAP, GAP]
  const inset = Math.max(clear, 0) / 4
  return [inset, inset]
}

/**
 * The two ends of an arrow between two shapes, in absolute points. Shapes that overlap have no
 * clear space to keep an end off, so both ends sit on the centre line, a quarter and three
 * quarters of the way from the source's centre to the target's: the arrow still runs source to
 * target, and does not reach back past the source's centre.
 */
function connectEnds(from: DrawingElement, to: DrawingElement): [Point, Point] {
  if (clearSpace(from, to) >= 0) {
    const [fromInset, toInset] = insets(from, to)
    return [edge(from, centreOf(to), fromInset), edge(to, centreOf(from), toInset)]
  }
  const [fx, fy] = centreOf(from)
  const [tx, ty] = centreOf(to)
  return [
    [round2(fx + (tx - fx) / 4), round2(fy + (ty - fy) / 4)],
    [round2(fx + (3 * (tx - fx)) / 4), round2(fy + (3 * (ty - fy)) / 4)],
  ]
}

/** x, y, width, height and relative points of a path given in absolute points. */
function pathFields(path: readonly Point[]): Fields {
  const [x, y] = path[0] ?? [0, 0]
  const points = path.map(([px, py]) => [round2(px - x), round2(py - y)] as const)
  const xs = points.map((p) => p[0])
  const ys = points.map((p) => p[1])
  return {
    x: round2(x),
    y: round2(y),
    width: round2(Math.max(...xs) - Math.min(...xs)),
    height: round2(Math.max(...ys) - Math.min(...ys)),
    points,
  }
}

function binding(shape: DrawingElement, gap: number = GAP): Fields {
  return { elementId: shape.id, focus: 0, gap }
}

function arrowHeads(run: Run, type: 'arrow' | 'line', opStyle: DrawingStyle | undefined): Fields {
  const given: Fields = { ...run.style, ...opStyle }
  return {
    startArrowhead: given['startArrowhead'] ?? null,
    endArrowhead:
      given['endArrowhead'] === undefined
        ? type === 'arrow'
          ? 'arrow'
          : null
        : given['endArrowhead'],
  }
}

function linearElement(
  run: Run,
  input: {
    type: 'arrow' | 'line'
    id: string
    path: readonly Point[]
    style: Fields
    opStyle: DrawingStyle | undefined
    start?: Fields
    end?: Fields
  },
): DrawingElement {
  const fields = pathFields(input.path)
  const { points, ...box } = fields
  return baseElement(
    run,
    input.type,
    input.id,
    box as { x: number; y: number; width: number; height: number },
    input.style,
    {
      ...extras(input.style),
      points,
      lastCommittedPoint: null,
      startBinding: input.start ?? null,
      endBinding: input.end ?? null,
      ...arrowHeads(run, input.type, input.opStyle),
      ...(input.type === 'arrow' ? { elbowed: false } : {}),
    },
  )
}

/** Re-cuts an arrow bound to a shape that moved: each bound end goes to its shape's edge. */
function recut(run: Run, arrow: DrawingElement): void {
  const start = boundShape(run, arrow['startBinding'])
  const end = boundShape(run, arrow['endBinding'])
  if (start === undefined && end === undefined) return
  const path = pointsOf(arrow).map(([px, py]) => [arrow.x + px, arrow.y + py] as Point)
  const first = path[0]
  const last = path[path.length - 1]
  if (first === undefined || last === undefined) return
  const [startInset, endInset] =
    start !== undefined && end !== undefined ? insets(start, end) : [GAP, GAP]
  if (start !== undefined && end !== undefined) {
    const [head, tail] = connectEnds(start, end)
    path[0] = head
    path[path.length - 1] = tail
  } else {
    path[0] =
      start === undefined
        ? first
        : edge(start, end === undefined ? last : centreOf(end), startInset)
    path[path.length - 1] =
      end === undefined ? last : edge(end, start === undefined ? first : centreOf(start), endInset)
  }
  assign(run, arrow, {
    ...pathFields(path),
    // what else the old binding says (the fixedPoint of an elbow arrow) stays
    ...(start === undefined
      ? {}
      : { startBinding: { ...(arrow['startBinding'] as Fields), ...binding(start, startInset) } }),
    ...(end === undefined
      ? {}
      : { endBinding: { ...(arrow['endBinding'] as Fields), ...binding(end, endInset) } }),
  })
  const label = labelOf(run, arrow)
  if (label !== undefined) placeLabel(run, label, arrow)
}

// ---- frames ----

/** The corners of the box an element covers: of its path for an arrow or a line, turned by its angle. */
function extent(element: DrawingElement): {
  left: number
  top: number
  right: number
  bottom: number
} {
  const points = pointsOf(element)
  const xs = points.length === 0 ? [0, element.width] : points.map((p) => p[0])
  const ys = points.length === 0 ? [0, element.height] : points.map((p) => p[1])
  const [cx, cy] = centreOf(element)
  const halfWidth = (Math.max(...xs) - Math.min(...xs)) / 2
  const halfHeight = (Math.max(...ys) - Math.min(...ys)) / 2
  const angle = numberOr(element['angle'], 0)
  const cos = Math.abs(Math.cos(angle))
  const sin = Math.abs(Math.sin(angle))
  const x = halfWidth * cos + halfHeight * sin
  const y = halfWidth * sin + halfHeight * cos
  return { left: cx - x, top: cy - y, right: cx + x, bottom: cy + y }
}

/** Notes what the operation in progress placed, itself or a frame, for `leaveFrames`. */
function place(run: Run): void {
  for (const id of run.touched) run.placed.add(id)
}

/** True when nothing of the element's box is within the frame's. */
function liesOutside(element: DrawingElement, frame: DrawingElement): boolean {
  const own = extent(element)
  const outer = extent(frame)
  return (
    own.right < outer.left ||
    own.left > outer.right ||
    own.bottom < outer.top ||
    own.top > outer.bottom
  )
}

/**
 * Takes out of its frame every element the operations placed, itself or its frame, that ends the patch wholly
 * outside it: the editor and the render would clip all of it away. A label goes with its shape.
 */
function leaveFrames(run: Run): void {
  for (const element of run.elements) {
    if (element.isDeleted || typeof element['containerId'] === 'string') continue
    const frameId = element['frameId']
    if (typeof frameId !== 'string') continue
    const frame = run.byId.get(frameId)
    if (frame === undefined || frame.isDeleted) continue
    if (!run.placed.has(element.id) && !run.placed.has(frame.id)) continue
    if (!liesOutside(element, frame)) continue
    assign(run, element, { frameId: null })
    const label = labelOf(run, element)
    if (label !== undefined) assign(run, label, { frameId: null })
  }
}

// ---- the operations ----

function applyAdd(run: Run, op: AddOp): void {
  const id = op.id ?? freshId(run)
  if (run.byId.has(id)) throw new OpFailure('the id ' + JSON.stringify(id) + ' is already used')
  const style = resolveStyle(run, op.style)

  if (op.type === 'text') {
    const text = textElement(run, { id, text: op.text ?? '', style, x: op.x, y: op.y })
    register(run, { ...text, width: op.width ?? text.width, height: op.height ?? text.height })
    return
  }

  const width = op.width ?? 160
  if (op.type === 'arrow' || op.type === 'line') {
    const path: Point[] = [
      [op.x, op.y],
      [op.x + width, op.y + (op.height ?? 0)],
    ]
    const line = register(
      run,
      linearElement(run, { type: op.type, id, path, style, opStyle: op.style }),
    )
    if (op.text) addLabel(run, line, op.text, style)
    return
  }

  const box = { x: op.x, y: op.y, width, height: op.height ?? 80 }
  const more = op.type === 'frame' ? { ...extras(style), name: op.text ?? null } : extras(style)
  const shape = register(run, baseElement(run, op.type, id, box, style, more))
  if (op.text && op.type !== 'frame') addLabel(run, shape, op.text, style)
}

function applyUpdate(run: Run, op: UpdateOp): void {
  const element = need(run, op.id)
  // Validation knows only the ids the list names; a label a delete cascades to is known here.
  const knows = (id: unknown): boolean =>
    typeof id === 'string' && run.byId.has(id) && !run.deleted.has(id)
  for (const [key, value] of Object.entries(op.set)) {
    const [problem] = fieldProblems(key, value, knows)
    if (problem !== undefined) throw new OpFailure('set.' + key + ' ' + problem)
  }
  if (element.type !== 'text') {
    const key = ['text', 'originalText'].find((name) => Object.hasOwn(op.set, name))
    if (key !== undefined) {
      const framed = element.type === 'frame' || element.type === 'magicframe'
      const way = framed ? FRAME_WAY : LABELABLE.has(element.type) ? LABEL_WAY : TEXT_WAY
      throw new OpFailure('set.' + key + ' on a ' + element.type + ' draws nothing: ' + way)
    }
  }
  const linear = element.type === 'arrow' || element.type === 'line'
  if (linear && op.set['points'] === undefined) {
    const key = ['width', 'height'].find((name) => Object.hasOwn(op.set, name))
    if (key !== undefined) {
      throw new OpFailure('set.' + key + ' on a ' + element.type + ' draws nothing: set points')
    }
  }
  const fields: Fields = { ...op.set }
  // The box of a path is that of its points, which are kept as given.
  const routed = linear && fields['points'] !== undefined
  if (routed) {
    const { width, height } = pathFields(fields['points'] as Point[])
    fields['width'] = width
    fields['height'] = height
  }
  const next = { ...element, ...fields }
  const newText =
    element.type === 'text' &&
    typeof fields['text'] === 'string' &&
    fields['text'] !== element['text']
  // A chosen width breaks the lines, so a change of what decides them breaks the original again.
  const rewrap =
    element.type === 'text' &&
    next['autoResize'] === false &&
    ['width', 'fontSize'].some((key) => fields[key] !== undefined && fields[key] !== element[key])
  const retextLabel = newText || rewrap
  if (retextLabel) {
    // Stored before the lines break, so a text that carried no original keeps its words.
    fields['originalText'] ??= newText
      ? fields['text']
      : (element['originalText'] ?? element['text'])
    const source = newText ? fields['text'] : fields['originalText']
    const sized = retextFields(next, String(source))
    fields['text'] = sized['text']
    fields['width'] ??= sized['width']
    fields['height'] ??= sized['height']
  }
  const box = [element.x, element.y, element.width, element.height]
  assign(run, element, fields)
  const container =
    typeof element['containerId'] === 'string' ? run.byId.get(element['containerId']) : undefined
  if (
    retextLabel &&
    container !== undefined &&
    fields['x'] === undefined &&
    fields['y'] === undefined
  ) {
    placeLabel(run, element, container)
  }
  const label = labelOf(run, element)
  if (fields['frameId'] !== undefined && label !== undefined) {
    assign(run, label, { frameId: element['frameId'] })
  }
  // A new box keeps the label centred and the arrows bound to it on its edge, as a move does.
  if (deepEqual(box, [element.x, element.y, element.width, element.height])) {
    if (fields['frameId'] !== undefined) place(run)
    return
  }
  if (label !== undefined) placeLabel(run, label, element)
  // A route just set is not cut again: the ends of an orthogonal one would slant.
  if (!routed) recutAround(run, new Set([element.id]))
  shiftLoops(run, element, element.x - box[0]!, element.y - box[1]!)
  place(run)
}

function applyDelete(run: Run, op: DeleteOp): void {
  const element = need(run, op.id)
  const doomed = new Set<string>([element.id])
  tombstone(run, element)
  const label = labelOf(run, element)
  if (label !== undefined) {
    doomed.add(label.id)
    tombstone(run, label)
  }
  for (const other of run.elements) {
    if (other.isDeleted || doomed.has(other.id)) continue
    const fields: Fields = {}
    for (const key of ['startBinding', 'endBinding'] as const) {
      const id = bindingId(other[key])
      if (id !== undefined && doomed.has(id)) fields[key] = null
    }
    const frameId = other['frameId']
    if (typeof frameId === 'string' && doomed.has(frameId)) fields['frameId'] = null
    const bound = boundList(other)
    if (bound.some((entry) => doomed.has(entry.id))) {
      fields['boundElements'] = bound.filter((entry) => !doomed.has(entry.id))
    }
    assign(run, other, fields)
  }
}

function applyConnect(run: Run, op: ConnectOp): void {
  const from = need(run, op.from)
  const to = need(run, op.to)
  for (const end of [from, to]) {
    if (!BINDABLE.has(end.type)) throw new OpFailure('a ' + end.type + ' cannot be bound')
  }
  const id = op.id ?? freshId(run)
  if (run.byId.has(id)) throw new OpFailure('the id ' + JSON.stringify(id) + ' is already used')
  const style = resolveStyle(run, op.style)
  const [fromInset, toInset] = insets(from, to)
  const path: Point[] = [...connectEnds(from, to)]
  const arrow = register(
    run,
    linearElement(run, {
      type: 'arrow',
      id,
      path,
      style,
      opStyle: op.style,
      start: binding(from, fromInset),
      end: binding(to, toInset),
    }),
  )
  if (op.label) addLabel(run, arrow, op.label, style)
  for (const shape of [from, to]) {
    assign(run, shape, { boundElements: [...boundList(shape), { id, type: 'arrow' }] })
  }
}

function applyLabel(run: Run, op: LabelOp): void {
  const container = need(run, op.id)
  if (!LABELABLE.has(container.type))
    throw new OpFailure('a ' + container.type + ' cannot carry a label')
  const label = labelOf(run, container)
  if (label !== undefined && label['text'] === op.text) return
  if (op.text === '') {
    if (label === undefined) return
    tombstone(run, label)
    assign(run, container, {
      boundElements: boundList(container).filter((entry) => entry.id !== label.id),
    })
    return
  }
  if (label === undefined) {
    addLabel(run, container, op.text, resolveStyle(run, undefined))
    return
  }
  retext(run, label, op.text)
  placeLabel(run, label, container)
}

/** An arrow bound to one shape at both ends has no line between two shapes to be cut on: it keeps its route. */
function isLoop(arrow: DrawingElement): boolean {
  const start = bindingId(arrow['startBinding'])
  return start !== undefined && start === bindingId(arrow['endBinding'])
}

/** Takes the loops of a shape, and their labels, along by the step the shape made. */
function shiftLoops(run: Run, shape: DrawingElement, dx: number, dy: number): void {
  for (const arrow of run.elements) {
    if (arrow.isDeleted || arrow.type !== 'arrow' || !isLoop(arrow)) continue
    if (bindingId(arrow['startBinding']) !== shape.id) continue
    for (const element of [arrow, labelOf(run, arrow)]) {
      if (element === undefined) continue
      assign(run, element, { x: round2(element.x + dx), y: round2(element.y + dy) })
    }
  }
}

/**
 * Re-cuts the arrows a change of the `moved` elements leaves off their shapes: an arrow not in the set that is
 * bound to one of them, and an arrow in the set that is bound to one that is not (its bindings win).
 */
function recutAround(run: Run, moved: ReadonlySet<string>): void {
  for (const arrow of run.elements) {
    if (arrow.isDeleted || arrow.type !== 'arrow' || isLoop(arrow)) continue
    const ends = [bindingId(arrow['startBinding']), bindingId(arrow['endBinding'])].filter(
      (id): id is string => id !== undefined && run.byId.get(id)?.isDeleted === false,
    )
    const anchored = ends.some((id) => moved.has(id))
    const detached = ends.some((id) => !moved.has(id))
    if (moved.has(arrow.id) ? detached : anchored) recut(run, arrow)
  }
}

function applyMove(run: Run, op: MoveOp): void {
  const moving = new Set<string>()
  // A child this patch already put wholly outside does not ride along: `leaveFrames` takes it out at the end,
  // unless the frame ends over it. A label counts as its shape. An id the move names moves all the same.
  const leftBehind = (child: DrawingElement, frame: DrawingElement): boolean => {
    const container = child['containerId']
    const shape = (typeof container === 'string' ? run.byId.get(container) : undefined) ?? child
    return (run.placed.has(shape.id) || run.placed.has(frame.id)) && liesOutside(shape, frame)
  }
  const add = (element: DrawingElement): void => {
    if (moving.has(element.id)) return
    moving.add(element.id)
    const label = labelOf(run, element)
    if (label !== undefined) add(label)
    if (element.type !== 'frame') return
    for (const child of run.elements)
      if (!child.isDeleted && child['frameId'] === element.id && !leftBehind(child, element))
        add(child)
  }

  for (const id of op.ids) add(need(run, id))
  // An arrow whose two ends move goes with them as it is, its route included.
  for (const arrow of run.elements) {
    if (arrow.isDeleted || arrow.type !== 'arrow') continue
    const start = boundShape(run, arrow['startBinding'])
    const end = boundShape(run, arrow['endBinding'])
    if (start !== undefined && end !== undefined && moving.has(start.id) && moving.has(end.id))
      add(arrow)
  }
  for (const id of moving) {
    const element = need(run, id)
    assign(run, element, { x: round2(element.x + op.dx), y: round2(element.y + op.dy) })
  }
  recutAround(run, moving)
  place(run)
}

function applyGroup(run: Run, op: GroupOp): void {
  const groupId = op.groupId ?? freshId(run)
  const members = new Map<string, DrawingElement>()
  for (const id of op.ids) {
    const element = need(run, id)
    members.set(element.id, element)
    const label = labelOf(run, element)
    if (label !== undefined) members.set(label.id, label)
  }
  for (const element of members.values()) {
    const groupIds = Array.isArray(element['groupIds']) ? (element['groupIds'] as string[]) : []
    if (groupIds.includes(groupId)) continue
    assign(run, element, { groupIds: [...groupIds, groupId] })
  }
}

function applyOne(run: Run, op: DrawingOp): void {
  switch (op.op) {
    case 'add':
      return applyAdd(run, op)
    case 'update':
      return applyUpdate(run, op)
    case 'delete':
      return applyDelete(run, op)
    case 'connect':
      return applyConnect(run, op)
    case 'label':
      return applyLabel(run, op)
    case 'move':
      return applyMove(run, op)
    case 'group':
      return applyGroup(run, op)
  }
}

/**
 * Applies the operations in order to a copy of the document. All are checked first; any fault returns
 * `ok: false` with the input untouched and the faults listed by operation index.
 */
export function applyOps(
  doc: DrawingFile,
  ops: readonly DrawingOp[],
  options: ApplyOptions = {},
): ApplyResult {
  const errors = validate(doc, ops)
  for (const problem of styleProblems({ ...options.style })) {
    errors.push({ index: -1, message: 'options.style.' + problem })
  }
  if (errors.length > 0) return { ok: false, errors }

  const copy = clone(doc)
  const random = options.random ?? Math.random
  const run: Run = {
    elements: copy.elements,
    latest: latestIndex(copy.elements),
    byId: new Map(copy.elements.map((element) => [element.id, element])),
    changed: new Set(),
    touched: new Set(),
    placed: new Set(),
    deleted: new Set(),
    ids: options.ids ?? (() => generateId(run)),
    random,
    now: options.now ?? Date.now,
    style: options.style ?? {},
  }
  for (const [index, op] of ops.entries()) {
    run.touched.clear()
    try {
      applyOne(run, op)
    } catch (error) {
      if (!(error instanceof OpFailure)) throw error
      const fault: OpError = { index, message: error.message }
      if (error.missing) fault.missing = true
      return { ok: false, errors: [fault] }
    }
  }
  leaveFrames(run)
  // The last gate: whatever the checks above let through, the result is a file validateDrawing accepts.
  const before = new Set(validateDrawing(doc).map((p) => p.path + ' ' + p.message))
  const broken = validateDrawing(copy).filter((p) => !before.has(p.path + ' ' + p.message))
  if (broken.length > 0) {
    const errors = broken.map((p) => ({
      index: -1,
      message: 'the result is not a valid drawing: ' + p.path + ' ' + p.message,
    }))
    return { ok: false, errors }
  }
  return { ok: true, doc: copy, changed: [...run.changed] }
}
