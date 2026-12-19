// Reads an Obsidian Excalidraw plugin file (`.excalidraw.md`) into a standard drawing. Import only: nothing here
// writes that format. Written from the plugin's documented file layout, never from its code (the plugin is AGPL).

import LZString from 'lz-string'
import { parseDrawing } from './format.js'
import type { DrawingFile, DrawingProblem } from './format.js'

export interface ObsidianDrawing {
  ok: true
  /** The scene of the `## Drawing` block, valid by `validateDrawing`. */
  doc: DrawingFile
  /** `{ fileId: path }` from `## Embedded Files`; the caller reads each path and fills `doc.files`. */
  embeddedFiles: Record<string, string>
  /** `{ elementId: '[[note]]' }` from `## Element Links`. */
  elementLinks: Record<string, string>
  warnings: string[]
}

export type ObsidianImport = ObsidianDrawing | { ok: false; problems: DrawingProblem[] }

interface Failure {
  ok: false
  problems: DrawingProblem[]
}

type Block = { ok: true; language: string; body: string } | Failure

const FRONT_MATTER_RE = /^---\n([\s\S]*?)\n---(?:\n|$)/
const PLUGIN_KEY_RE = /^excalidraw-plugin\s*:/m
const HEADING_RE = /^## (.+)$/
const FENCE_OPEN_RE = /^```(\S+)\s*$/
const FENCE_CLOSE_RE = /^```\s*$/
const TEXT_ENTRY_RE = /^(.*?)\s*\^([\w-]+)\s*$/
const LINK_ENTRY_RE = /^([^:]+):\s*(\[\[[^\]]+\]\])\s*$/
const EMBED_ENTRY_RE = /^([^:]+):\s*!?\[\[([^\]|]+)(?:\|[^\]]*)?\]\]\s*$/

function normalise(text: string): string {
  return text.replace(/\r\n?/g, '\n')
}

function failure(message: string): Failure {
  return { ok: false, problems: [{ path: '', message }] }
}

/** True when the front matter has the key `excalidraw-plugin`. */
export function isObsidianExcalidraw(text: string): boolean {
  const match = FRONT_MATTER_RE.exec(normalise(text))
  if (match === null) return false
  return PLUGIN_KEY_RE.test(match[1] ?? '')
}

/** The lines under each `## ` heading, by the heading's text. */
function sectionsOf(text: string): Map<string, string[]> {
  const sections = new Map<string, string[]>()
  let current: string[] | undefined
  for (const line of text.split('\n')) {
    if (line.trim() === '%%') continue
    const heading = HEADING_RE.exec(line)
    if (heading !== null) {
      current = []
      sections.set((heading[1] ?? '').trim(), current)
    } else if (line.startsWith('# ')) {
      current = undefined
    } else {
      current?.push(line)
    }
  }
  return sections
}

/** The first fenced block of the Drawing section: its language and its body. */
function drawingBlock(lines: string[]): Block {
  const start = lines.findIndex((line) => FENCE_OPEN_RE.test(line))
  if (start === -1) return failure('no fenced block under ## Drawing')
  const end = lines.findIndex((line, index) => index > start && FENCE_CLOSE_RE.test(line))
  if (end === -1) return failure('the drawing block is not closed')
  const language = FENCE_OPEN_RE.exec(lines[start] ?? '')?.[1] ?? ''
  return { ok: true, language, body: lines.slice(start + 1, end).join('\n') }
}

/** The scene's JSON text: the block as it is, or decompressed with its whitespace ignored. */
function sceneText(language: string, body: string): { ok: true; text: string } | Failure {
  if (language === 'json') return { ok: true, text: body }
  if (language !== 'compressed-json') return failure(`unknown drawing block language ${language}`)
  const text = LZString.decompressFromBase64(body.replace(/\s+/g, ''))
  if (!text) return failure('the compressed drawing does not decompress')
  return { ok: true, text }
}

/** `<text> ^<id>` entries; an entry may span several lines up to the line that ends in its id. */
function textEntries(lines: string[]): Map<string, string> {
  const entries = new Map<string, string>()
  let pending: string[] = []
  for (const line of lines) {
    const entry = TEXT_ENTRY_RE.exec(line)
    if (entry === null) {
      if (line.trim() !== '') pending.push(line)
      continue
    }
    pending.push(entry[1] ?? '')
    entries.set(entry[2] ?? '', pending.join('\n'))
    pending = []
  }
  return entries
}

/** Each `key: value` line of a section, the value the second group; a line that matches no pattern is a warning. */
function keyedLines(
  lines: string[],
  pattern: RegExp,
  section: string,
  warnings: string[],
): Record<string, string> {
  const values: Record<string, string> = {}
  for (const line of lines) {
    if (line.trim() === '') continue
    const entry = pattern.exec(line)
    if (entry === null) {
      warnings.push(`unreadable line in ${section}: ${line.trim()}`)
      continue
    }
    values[(entry[1] ?? '').trim()] = entry[2] ?? ''
  }
  return values
}

/** A text element the scene left empty takes its text from the Text Elements section. */
function fillEmptyTexts(doc: DrawingFile, entries: ReadonlyMap<string, string>): void {
  for (const element of doc.elements) {
    if (element.type !== 'text' || element['text'] !== '') continue
    const text = entries.get(element.id)
    if (text === undefined) continue
    element['text'] = text
    element['originalText'] = text
  }
}

/** Reads an Obsidian Excalidraw file: the scene as a standard drawing, its image and link references beside it. */
export function importObsidianMarkdown(text: string): ObsidianImport {
  if (!isObsidianExcalidraw(text)) {
    return failure('not an Obsidian Excalidraw file: the front matter has no excalidraw-plugin key')
  }
  const sections = sectionsOf(normalise(text))
  const block = drawingBlock(sections.get('Drawing') ?? [])
  if (!block.ok) return block
  const scene = sceneText(block.language, block.body)
  if (!scene.ok) return scene
  const parsed = parseDrawing(scene.text)
  if (!parsed.ok) return parsed

  const doc = parsed.doc
  fillEmptyTexts(doc, textEntries(sections.get('Text Elements') ?? []))
  const warnings: string[] = []
  const embeddedFiles = keyedLines(
    sections.get('Embedded Files') ?? [],
    EMBED_ENTRY_RE,
    'Embedded Files',
    warnings,
  )
  const elementLinks = keyedLines(
    sections.get('Element Links') ?? [],
    LINK_ENTRY_RE,
    'Element Links',
    warnings,
  )
  const loaded = doc.files ?? {}
  for (const [fileId, path] of Object.entries(embeddedFiles)) {
    if (!Object.hasOwn(loaded, fileId)) {
      warnings.push(`image ${fileId} is ${path} in the vault and was not loaded`)
    }
  }
  return { ok: true, doc, embeddedFiles, elementLinks, warnings }
}
