// The rendered image of a drawing, kept beside it: a list shows it without loading Excalidraw. A preview is keyed
// by the drawing's id and the `sceneHash` of the drawing as saved, so a stale image is never served as current.

import { assertDrawingId } from './workspace.js'
import type { DrawingId } from './workspace.js'

export type PreviewType = 'image/png' | 'image/svg+xml'

export const PREVIEW_TYPES: readonly PreviewType[] = ['image/png', 'image/svg+xml']

export interface Preview {
  type: PreviewType
  bytes: Uint8Array
}

export interface PreviewStore {
  /** The preview of `id` rendered from scene `scene`, or `null` when there is none for that scene. */
  get(id: DrawingId, scene: string): Promise<Preview | null>
  put(id: DrawingId, scene: string, type: PreviewType, bytes: Uint8Array): Promise<void>
}

/** Keeps the latest preview of each drawing; a put for a new scene replaces the old one. */
export function createMemoryPreviewStore(): PreviewStore {
  const previews = new Map<DrawingId, Preview & { scene: string }>()

  const get = async (id: DrawingId, scene: string): Promise<Preview | null> => {
    assertDrawingId(id)
    const found = previews.get(id)
    if (found === undefined || found.scene !== scene) return null
    return { type: found.type, bytes: found.bytes.slice() }
  }

  const put = async (
    id: DrawingId,
    scene: string,
    type: PreviewType,
    bytes: Uint8Array,
  ): Promise<void> => {
    assertDrawingId(id)
    previews.set(id, { scene, type, bytes: bytes.slice() })
  }

  return { get, put }
}
