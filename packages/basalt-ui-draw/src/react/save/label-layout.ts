// Undo makes the editor lay out every bound label it touches again with this browser's text metrics, so a label
// another writer placed (the Obsidian plugin) moves. While nothing that determines a label's layout differs from a
// stored revision, the label takes that revision's place and size.

import type { DrawingElement } from '../../core/index.js'

interface Layout {
  containerX: number
  containerY: number
  x: number
  y: number
  width: number
  height: number
  text: unknown
}

type Fields = Record<string, unknown>

/** Below this a difference is the float noise of a move, not a new layout. */
const NOISE = 1e-6

const number = (value: unknown): number => (typeof value === 'number' ? value : 0)

/** Everything a label's layout follows from, but where its container is. */
function keyOf(label: Fields, container: Fields): string {
  return JSON.stringify([
    label['id'],
    label['originalText'] ?? label['text'],
    label['fontSize'],
    label['fontFamily'],
    label['textAlign'],
    label['verticalAlign'],
    label['angle'] ?? 0,
    container['id'],
    container['width'],
    container['height'],
    container['angle'] ?? 0,
    container['points'] ?? null,
  ])
}

function* labelsOf(elements: readonly Fields[]): Generator<[Fields, Fields]> {
  const byId = new Map(elements.map((element) => [element['id'], element]))
  for (const label of elements) {
    if (label['type'] !== 'text' || label['isDeleted'] === true) continue
    const container = byId.get(label['containerId'])
    if (container !== undefined && container['isDeleted'] !== true) yield [label, container]
  }
}

export interface LabelLayouts {
  /** Takes the labels of a stored revision; the newest revision wins for the same key. */
  remember(elements: readonly DrawingElement[]): void
  /** `elements` with every known label back in its stored layout, or `null` when none moved. */
  restore<T extends object>(elements: readonly T[]): T[] | null
}

export function createLabelLayouts(): LabelLayouts {
  const layouts = new Map<string, Layout>()
  return {
    remember(elements) {
      for (const [label, container] of labelsOf(elements)) {
        layouts.set(keyOf(label, container), {
          containerX: number(container['x']),
          containerY: number(container['y']),
          x: number(label['x']),
          y: number(label['y']),
          width: number(label['width']),
          height: number(label['height']),
          text: label['text'],
        })
      }
    },
    restore<T extends object>(elements: readonly T[]) {
      const restored = new Map<unknown, Fields>()
      for (const [label, container] of labelsOf(elements as readonly Fields[])) {
        const layout = layouts.get(keyOf(label, container))
        if (layout === undefined) continue
        // the stored numbers themselves where the container is where it was, else moved along with it
        const dx = number(container['x']) - layout.containerX
        const dy = number(container['y']) - layout.containerY
        const next = {
          x: dx === 0 ? layout.x : layout.x + dx,
          y: dy === 0 ? layout.y : layout.y + dy,
          width: layout.width,
          height: layout.height,
        }
        const moved = Object.entries(next).some(
          ([key, value]) => Math.abs(number(label[key]) - value) > NOISE,
        )
        if (!moved && label['text'] === layout.text) continue
        restored.set(label['id'], {
          ...label,
          ...next,
          text: layout.text,
          version: number(label['version']) + 1,
          versionNonce: Math.floor(Math.random() * 2 ** 31),
          updated: Date.now(),
        })
      }
      if (restored.size === 0) return null
      return elements.map((element) => (restored.get((element as Fields)['id']) as T) ?? element)
    },
  }
}
