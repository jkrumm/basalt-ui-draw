// What the toolbar and the properties panel read off the editor: the active tool, how many elements are selected
// and the style they share. With nothing selected the style is the one the next shape is drawn with.

import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { AppState, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { useEffect, useState, useSyncExternalStore } from 'react'

export type StrokeStyle = 'solid' | 'dashed' | 'dotted'

/** The editor's three stroke widths, by the key its next-shape setting uses and the width an element stores. */
export const STROKE_WIDTHS = { thin: 1, medium: 2, bold: 4 } as const
export type StrokeWidthKey = keyof typeof STROKE_WIDTHS

/** A property shared by everything selected, or `null` where the selection differs. */
export interface ChromeState {
  tool: string
  selected: number
  /** The editor is read-only: the chrome draws no tool and no panel. */
  viewMode: boolean
  strokeColor: string | null
  backgroundColor: string | null
  strokeWidth: number | null
  strokeStyle: StrokeStyle | null
  roughness: number | null
  opacity: number | null
}

const shared = <T>(values: readonly T[]): T | null => {
  const [first] = values
  return first !== undefined && values.every((value) => value === first) ? first : null
}

export function readChromeState(
  elements: readonly ExcalidrawElement[],
  appState: Pick<
    AppState,
    | 'activeTool'
    | 'selectedElementIds'
    | 'currentItemStrokeColor'
    | 'currentItemBackgroundColor'
    | 'currentItemStrokeWidthKey'
    | 'currentItemStrokeStyle'
    | 'currentItemRoughness'
    | 'currentItemOpacity'
    | 'viewModeEnabled'
  >,
): ChromeState {
  const selected = elements.filter(
    (element) => !element.isDeleted && appState.selectedElementIds[element.id] === true,
  )
  const base = {
    tool: appState.activeTool.type,
    selected: selected.length,
    viewMode: appState.viewModeEnabled,
  }
  if (selected.length === 0) {
    return {
      ...base,
      strokeColor: appState.currentItemStrokeColor,
      backgroundColor: appState.currentItemBackgroundColor,
      strokeWidth: STROKE_WIDTHS[appState.currentItemStrokeWidthKey],
      strokeStyle: appState.currentItemStrokeStyle,
      roughness: appState.currentItemRoughness,
      opacity: appState.currentItemOpacity,
    }
  }
  return {
    ...base,
    strokeColor: shared(selected.map((element) => element.strokeColor)),
    backgroundColor: shared(selected.map((element) => element.backgroundColor)),
    strokeWidth: shared(selected.map((element) => element.strokeWidth)),
    strokeStyle: shared(selected.map((element) => element.strokeStyle)),
    roughness: shared(selected.map((element) => element.roughness)),
    opacity: shared(selected.map((element) => element.opacity)),
  }
}

const same = (a: ChromeState, b: ChromeState): boolean =>
  (Object.keys(a) as (keyof ChromeState)[]).every((key) => a[key] === b[key])

const readNow = (api: ExcalidrawImperativeAPI): ChromeState =>
  readChromeState(api.getSceneElements(), api.getAppState())

/** The chrome's view of the editor; it re-renders only when one of these values changes. */
export function useChromeState(api: ExcalidrawImperativeAPI): ChromeState {
  const [state, setState] = useState(() => readNow(api))
  useEffect(() => {
    const sync = (next: ChromeState): void => setState((prev) => (same(prev, next) ? prev : next))
    sync(readNow(api))
    return api.onChange((elements, appState) => sync(readChromeState(elements, appState)))
  }, [api])
  return state
}

/** Whether the editor is read-only; `false` until it has loaded, when nothing can act on it yet. */
export function useViewMode(api: ExcalidrawImperativeAPI | null): boolean {
  return useSyncExternalStore(
    (change) => api?.onChange(change) ?? (() => {}),
    () => api?.getAppState().viewModeEnabled ?? false,
    () => false,
  )
}
