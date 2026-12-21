// How the parts after the canvas (save, files, notecard, theme, chrome) add to the one editor without each
// editing DrawCanvas: they hand props to `mergeCanvasProps` and register export transforms.

import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { AppState, BinaryFiles, ExcalidrawProps } from '@excalidraw/excalidraw/types'

export type CanvasProps = Partial<ExcalidrawProps>

/** Props whose handlers are chained in order; any other prop set by two parts is a mistake. */
const CHAINED = [
  'onChange',
  'onPaste',
  'onLibraryChange',
  'onPointerUpdate',
  'onInitialize',
  'onLinkOpen',
] as const

type Handler = (...args: unknown[]) => unknown

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  typeof (value as PromiseLike<unknown> | undefined)?.then === 'function'

/** Calls each handler in order with the same arguments, once each, and hands back their results. */
function chain(handlers: Handler[], reduce: (results: unknown[]) => unknown): Handler {
  return (...args) => {
    const results = handlers.map((handler) => handler(...args))
    return results.some(isThenable) ? Promise.all(results).then(reduce) : reduce(results)
  }
}

/** `initialData` the editor resolves itself: a function it calls or a promise it awaits. */
const isDeferred = (source: unknown): boolean => typeof source === 'function' || isThenable(source)

const settle = (source: unknown): unknown => (typeof source === 'function' ? source() : source)

/** Two resolved `initialData` objects as one, their keys side by side; `null` adds nothing. */
function combineInitialData(current: unknown, next: unknown): unknown {
  if (current === null || current === undefined) return next
  if (next === null || next === undefined) return current
  const merged: Record<string, unknown> = { ...(current as Record<string, unknown>) }
  for (const [key, value] of Object.entries(next as Record<string, unknown>)) {
    if (key === 'libraryItems' && Array.isArray(merged[key]) && Array.isArray(value)) {
      merged[key] = [...(merged[key] as unknown[]), ...(value as unknown[])]
      continue
    }
    if (key in merged && process.env.NODE_ENV !== 'production') {
      throw new Error(`mergeCanvasProps: initialData.${key} is set by two parts`)
    }
    merged[key] = value
  }
  return merged
}

/** Two parts' `initialData` as one; where either is deferred, a function that resolves both, then combines them. */
function mergeInitialData(current: unknown, next: unknown): unknown {
  if (!isDeferred(current) && !isDeferred(next)) return combineInitialData(current, next)
  return async () => {
    const [first, second] = await Promise.all([settle(current), settle(next)])
    return combineInitialData(first, second)
  }
}

/**
 * One props object from several parts, in order. `onChange`, `onLibraryChange`, `onPointerUpdate`, `onLinkOpen` and `onInitialize` run
 * each part's function; `onPaste` runs each and lets the editor paste only if all returned true.
 * `initialData` sources (object, promise, function or `null`) are combined key by key, their `libraryItems` in order. Any other prop (or
 * `initialData` key) given by two parts throws in development (the later one wins in production).
 */
export function mergeCanvasProps(...parts: CanvasProps[]): CanvasProps {
  const merged: Record<string, unknown> = {}
  const handlers = new Map<string, Handler[]>()
  for (const part of parts) {
    for (const [name, value] of Object.entries(part)) {
      if (value === undefined) continue
      if ((CHAINED as readonly string[]).includes(name)) {
        handlers.set(name, [...(handlers.get(name) ?? []), value as Handler])
        continue
      }
      if (name === 'initialData' && name in merged) {
        merged[name] = mergeInitialData(merged[name], value)
        continue
      }
      if (name in merged && process.env.NODE_ENV !== 'production') {
        throw new Error(`mergeCanvasProps: ${name} is set by two parts`)
      }
      merged[name] = value
    }
  }
  for (const [name, list] of handlers) {
    if (list.length === 1) merged[name] = list[0]
    else if (name === 'onPaste')
      merged[name] = chain(list, (results) => results.every((r) => r === true))
    else merged[name] = chain(list, () => undefined)
  }
  return merged as CanvasProps
}

/** What an export draws: the elements, the app state and the files of the drawing. */
export interface ExportScene {
  elements: readonly ExcalidrawElement[]
  appState: Partial<AppState>
  files: BinaryFiles
}

export type ExportTransform = (scene: ExportScene) => ExportScene

const transforms: ExportTransform[] = []

/** Adds a transform every export runs, in registration order. Returns the function that removes it. */
export function registerExportTransform(transform: ExportTransform): () => void {
  transforms.push(transform)
  return () => {
    const index = transforms.indexOf(transform)
    if (index >= 0) transforms.splice(index, 1)
  }
}

/** The scene after every registered transform; the scene itself when none is registered. */
export function runExportTransforms(scene: ExportScene): ExportScene {
  return transforms.reduce((current, transform) => transform(current), scene)
}
