// A compact text view of a drawing: what an agent reads instead of 900 lines of JSON.
import type { DrawingElement, DrawingFile } from './format.js'

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function quote(text: string): string {
  return `"${text.replaceAll('"', '\\"').replaceAll('\n', '\\n')}"`
}

function round(value: number): number {
  return Math.round(value)
}

function bindingEnd(
  element: DrawingElement,
  key: 'startBinding' | 'endBinding',
): string | undefined {
  const binding = element[key]
  if (typeof binding !== 'object' || binding === null) return undefined
  return str((binding as { elementId?: unknown }).elementId)
}

/** The text of a label, by the id of the shape or arrow it is bound to. */
function labels(elements: readonly DrawingElement[]): Map<string, string> {
  const result = new Map<string, string>()
  for (const element of elements) {
    if (element.isDeleted || element.type !== 'text') continue
    const container = str(element['containerId'])
    if (container !== undefined && !result.has(container) && typeof element['text'] === 'string') {
      result.set(container, element['text'])
    }
  }
  return result
}

/** The text a text element holds, or the name a frame carries; a shape's label comes from its bound text. */
function labelOf(element: DrawingElement): string | undefined {
  if (element.type === 'text') return str(element['text'])
  if (element.type === 'frame' || element.type === 'magicframe') return str(element['name'])
  return undefined
}

/**
 * One header line, then one line per element that is not deleted, in array order. A label is not a
 * line of its own: it shows on its container. Ends with a newline.
 */
export function outlineDrawing(doc: DrawingFile): string {
  const live = doc.elements.filter((element) => !element.isDeleted)
  const deleted = doc.elements.length - live.length
  const bound = labels(doc.elements)
  const lines = [`drawing: ${live.length} elements${deleted > 0 ? `, ${deleted} deleted` : ''}`]

  for (const element of live) {
    if (element.type === 'text' && str(element['containerId']) !== undefined) continue
    const label = labelOf(element) ?? bound.get(element.id)
    const parts = [element.id, element.type]
    if (label !== undefined) parts.push(quote(label))
    parts.push(
      `x=${round(element.x)}`,
      `y=${round(element.y)}`,
      `w=${round(element.width)}`,
      `h=${round(element.height)}`,
    )
    const from = bindingEnd(element, 'startBinding')
    if (from !== undefined) parts.push(`from=${from}`)
    const to = bindingEnd(element, 'endBinding')
    if (to !== undefined) parts.push(`to=${to}`)
    const groups = element['groupIds']
    if (Array.isArray(groups) && groups.length > 0) parts.push(`group=${groups.join('+')}`)
    const frame = str(element['frameId'])
    if (frame !== undefined) parts.push(`frame=${frame}`)
    const file = str(element['fileId'])
    if (file !== undefined) parts.push(`file=${file}`)
    const link = str(element['link'])
    if (link !== undefined) parts.push(`link=${link}`)
    const custom = element['customData']
    const note =
      typeof custom === 'object' && custom !== null
        ? str((custom as { noteId?: unknown }).noteId)
        : undefined
    if (note !== undefined) parts.push(`note=${note}`)
    lines.push(parts.join(' '))
  }
  return `${lines.join('\n')}\n`
}

/** The text of every text element that is not deleted and the name of every frame, in array order. */
export function extractText(doc: DrawingFile): string[] {
  const result: string[] = []
  for (const element of doc.elements) {
    if (element.isDeleted) continue
    if (element.type === 'text' && typeof element['text'] === 'string') result.push(element['text'])
    else if (element.type === 'frame' || element.type === 'magicframe') {
      const name = str(element['name'])
      if (name !== undefined) result.push(name)
    }
  }
  return result
}
