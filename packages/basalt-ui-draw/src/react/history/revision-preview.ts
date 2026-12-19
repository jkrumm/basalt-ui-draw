// The picture of one revision: the editor's own export, 480 px on the long side and light, kept in memory per rev
// for as long as the panel is open.

import type { DrawingFile, Rev } from '../../core/index.js'
import { loadEngine } from '../canvas/engine.js'
import { renderPreview } from '../save/preview.js'
import type { PreviewEngine } from '../save/preview.js'

/** The long side of a revision's preview in pixels. */
export const REVISION_PREVIEW_SIZE = 480

export interface RevisionPreviews {
  /** The object URL of the picture of `rev`, drawn once. */
  get(rev: Rev, doc: DrawingFile): Promise<string>
  /** Releases every picture. */
  dispose(): void
}

export function createRevisionPreviews(
  engine: () => Promise<PreviewEngine> = loadEngine,
): RevisionPreviews {
  const urls = new Map<Rev, Promise<string>>()
  const draw = async (doc: DrawingFile): Promise<string> => {
    const blob = await renderPreview(
      {
        elements: doc.elements,
        appState: doc.appState,
        files: doc.files,
      } as never,
      await engine(),
      REVISION_PREVIEW_SIZE,
    )
    return URL.createObjectURL(blob)
  }
  return {
    get(rev, doc) {
      let url = urls.get(rev)
      if (url === undefined) {
        url = draw(doc)
        urls.set(rev, url)
        url.catch(() => urls.delete(rev)) // a failed picture is tried again on the next selection
      }
      return url
    },
    dispose() {
      for (const url of urls.values()) {
        void url.then(
          (value) => URL.revokeObjectURL(value),
          () => undefined,
        )
      }
      urls.clear()
    },
  }
}
