// How much of its limit the drawing takes: "Drawing 1.2 MB of 5 MB", in the footer (chrome's `footerExtra`).

import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { useFormat } from 'basalt-ui'
import { Status } from 'basalt-ui/ui/status'
import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import { MAX_DRAWING_BYTES, serialiseDrawing } from '../../core/index.js'
import type { DrawingElement, DrawingFileEntry } from '../../core/index.js'

/** From this share of the limit on the label warns. */
const WARN_AT = 0.8
const MEASURE_DEBOUNCE_MS = 500

export type SizeApi = Pick<
  ExcalidrawImperativeAPI,
  'onChange' | 'getSceneElementsIncludingDeleted' | 'getFiles'
>

const textEncoder = new TextEncoder()

/**
 * The serialised bytes of the scene as a save writes it: every element, deleted ones too, and the files the visible
 * ones use.
 */
export function drawingBytes(
  api: Pick<SizeApi, 'getSceneElementsIncludingDeleted' | 'getFiles'>,
): number {
  const elements = api.getSceneElementsIncludingDeleted()
  const files = api.getFiles()
  const used: Record<string, DrawingFileEntry> = {}
  for (const element of elements) {
    if (element.type !== 'image' || element.isDeleted || element.fileId === null) continue
    const file = files[element.fileId]
    if (file !== undefined) used[file.id] = file as unknown as DrawingFileEntry
  }
  const text = serialiseDrawing({
    type: 'excalidraw',
    version: 2,
    elements: elements as unknown as DrawingElement[],
    files: used,
  })
  return textEncoder.encode(text).length
}

/** The size of the open drawing, measured after its changes settle; `null` without an editor. */
export function useDrawingSize(api: SizeApi | null): number | null {
  const [size, setSize] = useState<{ api: SizeApi; bytes: number } | null>(null)
  useEffect(() => {
    if (api === null) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const measure = (): void => {
      clearTimeout(timer)
      timer = setTimeout(() => setSize({ api, bytes: drawingBytes(api) }), MEASURE_DEBOUNCE_MS)
    }
    measure()
    const unsubscribe = api.onChange(measure)
    return () => {
      clearTimeout(timer)
      unsubscribe()
    }
  }, [api])
  return size !== null && size.api === api ? size.bytes : null
}

export interface SizeLabelProps {
  /** `useDrawingSize(api)`; `null` draws nothing. */
  bytes: number | null
  limit?: number | undefined
  className?: string | undefined
}

export function SizeLabel(props: SizeLabelProps): ReactElement | null {
  const { bytes, limit = MAX_DRAWING_BYTES, className } = props
  const f = useFormat()
  if (bytes === null) return null
  const tone = bytes >= limit ? 'bad' : bytes >= limit * WARN_AT ? 'warn' : 'neutral'
  return (
    <span data-slot="draw-size" data-tone={tone} className={className}>
      <Status
        tone={tone}
      >{`Drawing ${f.bytes(bytes)} of ${f.number(limit / 1024 / 1024)} MB`}</Status>
    </span>
  )
}
