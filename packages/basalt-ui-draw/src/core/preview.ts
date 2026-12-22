// The rendered image of a drawing, kept beside it: a list shows it without loading Excalidraw. A preview is keyed
// by the drawing's id and the `sceneHash` of the drawing as saved, so a stale image is never served as current.

import { assertDrawingId } from './workspace.js'
import type { DrawingId } from './workspace.js'

export type PreviewType = 'image/png' | 'image/svg+xml'

export const PREVIEW_TYPES: readonly PreviewType[] = ['image/png', 'image/svg+xml']

/** 1 has the drawing's page painted into the image; 2 has none on the default page, so it can be inverted. */
export type PreviewFormat = 1 | 2

export interface Preview {
  type: PreviewType
  bytes: Uint8Array
  /** Absent means 1. */
  format?: PreviewFormat
}

export interface PreviewStore {
  /** The preview of `id` rendered from scene `scene`, or `null` when there is none for that scene. */
  get(id: DrawingId, scene: string): Promise<Preview | null>
  put(
    id: DrawingId,
    scene: string,
    type: PreviewType,
    bytes: Uint8Array,
    format?: PreviewFormat,
  ): Promise<void>
}

/** Keeps the latest preview of each drawing; a put for a new scene replaces the old one. */
export function createMemoryPreviewStore(): PreviewStore {
  const previews = new Map<DrawingId, Preview & { scene: string }>()

  const get = async (id: DrawingId, scene: string): Promise<Preview | null> => {
    assertDrawingId(id)
    const found = previews.get(id)
    if (found === undefined || found.scene !== scene) return null
    const { type, bytes, format } = found
    return { type, bytes: bytes.slice(), ...(format === 2 && { format }) }
  }

  const put = async (
    id: DrawingId,
    scene: string,
    type: PreviewType,
    bytes: Uint8Array,
    format: PreviewFormat = 1,
  ): Promise<void> => {
    assertDrawingId(id)
    previews.set(id, { scene, type, bytes: bytes.slice(), format })
  }

  return { get, put }
}
