/**
 * What of a stored drawing anyone with its link may read: what the drawing shows. A deleted element stays in a file
 * as a tombstone with its text, and its image stays in `files`. An `iframe` element is a page of its own HTML,
 * which the editor renders whatever it is told about embeds.
 */
import type { DrawingElement, DrawingFile } from 'basalt-ui-draw/core'

const isEmbedded = (file: unknown): boolean => {
  const url = (file as { dataURL?: unknown } | null)?.dataURL
  return typeof url === 'string' && url.startsWith('data:')
}

type Binding = { readonly elementId?: unknown } | null | undefined

export function publicScene(doc: DrawingFile): DrawingFile {
  const shown = doc.elements.filter((element) => !element.isDeleted && element.type !== 'iframe')
  const ids = new Set<unknown>(shown.map((element) => element.id))

  /** A reference to an element that is left out would make the snapshot no valid file. */
  const unlinked = (element: DrawingElement): DrawingElement => {
    const kept = { ...element }
    for (const key of ['containerId', 'frameId'] as const) {
      if (kept[key] !== undefined && !ids.has(kept[key])) kept[key] = null
    }
    for (const key of ['startBinding', 'endBinding'] as const) {
      const binding = kept[key] as Binding
      if (binding !== undefined && binding !== null && !ids.has(binding.elementId)) kept[key] = null
    }
    const bound = kept['boundElements']
    if (Array.isArray(bound)) {
      kept['boundElements'] = bound.filter((entry: { id?: unknown }) => ids.has(entry.id))
    }
    return kept
  }

  const scene: DrawingFile = { ...doc, elements: shown.map(unlinked) }
  if (doc.files !== undefined) {
    const used = new Set<unknown>(shown.map((element) => element['fileId']))
    // Only an embedded file: a reader's browser would fetch any other address.
    scene.files = Object.fromEntries(
      Object.entries(doc.files).filter(([id, file]) => used.has(id) && isEmbedded(file)),
    )
  }
  return scene
}
