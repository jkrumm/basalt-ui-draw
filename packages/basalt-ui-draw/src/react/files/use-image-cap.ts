// Caps the images a person brings into the open drawing at MAX_IMAGE_SIDE. The scaled image is a new file under a
// new id and the elements are pointed at it, so nothing depends on how the editor caches an id it already has. The
// old file is left unused, and a save writes only files an element uses.

import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type {
  BinaryFileData,
  BinaryFiles,
  ExcalidrawImperativeAPI,
} from '@excalidraw/excalidraw/types'
import { notify, useFormat } from 'basalt-ui'
import { useEffect, useRef } from 'react'
import { hashText } from '../../core/index.js'
import type { CanvasProps } from '../canvas/extensions.js'
import { loadEngine } from '../canvas/engine.js'
import type { Engine } from '../canvas/engine.js'
import { downscaleImage, MAX_IMAGE_SIDE } from './downscale.js'
import type { DecodeImage } from './downscale.js'

/** The largest file the editor takes in, before it is scaled down. */
const MAX_INSERT_BYTES = 50 * 1024 * 1024

/**
 * Without these the editor scales every inserted image to 1440 px itself and refuses one over 4 MB, so the cap
 * would never see an image to scale.
 */
export const IMAGE_CAP_PROPS: CanvasProps = {
  imageOptions: {
    maxWidthOrHeight: Number.MAX_SAFE_INTEGER,
    maxFileSizeBytes: MAX_INSERT_BYTES,
  },
}

export type ImageCapApi = Pick<
  ExcalidrawImperativeAPI,
  'onChange' | 'getSceneElementsIncludingDeleted' | 'addFiles' | 'updateScene'
>

export type ImageCapEngine = Pick<Engine, 'CaptureUpdateAction'>

export interface ImageCapOptions {
  decode?: DecodeImage | undefined
  engine?: (() => Promise<ImageCapEngine>) | undefined
  /** Draws a byte count for the toast. */
  bytes: (count: number) => string
}

function blobOf(dataURL: string, type: string): Blob {
  const binary = atob(dataURL.slice(dataURL.indexOf(',') + 1))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type })
}

function dataURLOf(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.addEventListener('load', () => resolve(reader.result as string))
    reader.addEventListener('error', () => reject(new Error('the scaled image could not be read')))
    reader.readAsDataURL(blob)
  })
}

/**
 * Follows an editor and scales each image added from now on. A file made before this call, such as one the drawing
 * was opened with, stays as it is. Returns the stop.
 */
export function watchImageCap(api: ImageCapApi, options: ImageCapOptions): () => void {
  const since = Date.now()
  const seen = new Set<string>()
  /** Old file id to the scaled one: the editor's own insert and a redo can bring the old id back. */
  const replaced = new Map<string, string>()
  let engine: ImageCapEngine | undefined
  let stopped = false

  const repoint = (): void => {
    if (stopped || engine === undefined) return
    let changed = false
    const elements = api.getSceneElementsIncludingDeleted().map((element: ExcalidrawElement) => {
      if (element.type !== 'image' || element.isDeleted || element.fileId === null) return element
      const fileId = replaced.get(element.fileId)
      if (fileId === undefined) return element
      changed = true
      return {
        ...element,
        fileId,
        version: element.version + 1,
        versionNonce: Math.floor(Math.random() * 2 ** 31),
        updated: Date.now(),
      } as ExcalidrawElement
    })
    // no undo step of its own: undoing the paste must not bring back the large image
    if (changed) api.updateScene({ elements, captureUpdate: engine.CaptureUpdateAction.NEVER })
  }

  const scale = async (file: BinaryFileData): Promise<void> => {
    try {
      const blob = blobOf(file.dataURL, file.mimeType)
      const result = await downscaleImage(blob, MAX_IMAGE_SIDE, options.decode)
      if (!result.changed) return
      const dataURL = await dataURLOf(result.blob)
      engine = await (options.engine ?? loadEngine)()
      if (stopped) return
      const id = hashText(dataURL) as BinaryFileData['id']
      seen.add(id)
      api.addFiles([
        {
          id,
          dataURL: dataURL as BinaryFileData['dataURL'],
          mimeType: (result.blob.type || file.mimeType) as BinaryFileData['mimeType'],
          created: Date.now(),
        },
      ])
      replaced.set(file.id, id)
      repoint()
      notify('info', {
        message: `Image scaled to ${MAX_IMAGE_SIDE} px (${options.bytes(blob.size)} to ${options.bytes(result.blob.size)})`,
      })
    } catch (error) {
      notify('warning', {
        message: `The image stays at its full size: ${error instanceof Error ? error.message : String(error)}`,
      })
    }
  }

  const unsubscribe = api.onChange((_elements, _appState, files: BinaryFiles) => {
    for (const file of Object.values(files)) {
      if (seen.has(file.id)) continue
      seen.add(file.id)
      if (file.created >= since) void scale(file)
    }
    // after the editor's own update has finished
    if (replaced.size > 0) queueMicrotask(repoint)
  })

  return () => {
    stopped = true
    unsubscribe()
  }
}

/**
 * Caps the images of the editor behind `api`. Returns the props its canvas needs, for `mergeCanvasProps`:
 *
 * ```ts
 * const cap = useImageCap(api)
 * <DrawDocument canvas={mergeCanvasProps(cap, { onInitialize: setApi })} />
 * ```
 */
export function useImageCap(
  api: ImageCapApi | null,
  options: Omit<ImageCapOptions, 'bytes'> = {},
): CanvasProps {
  const f = useFormat()
  const latest = useRef({ options, bytes: f.bytes })
  useEffect(() => {
    latest.current = { options, bytes: f.bytes }
  })
  useEffect(() => {
    if (api === null) return
    return watchImageCap(api, {
      ...latest.current.options,
      bytes: (count) => latest.current.bytes(count),
    })
  }, [api])
  return IMAGE_CAP_PROPS
}
