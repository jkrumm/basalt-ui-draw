// The editor moves a selection with the arrow keys and records no undo step for it (0.18.0-0d9da45: neither its key
// down nor its key up captures), so Undo skips the move. A finished nudge is captured here as one step.

import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { KeyboardEvent } from 'react'
import type { Engine } from './engine.js'

/** The versions before the arrow keys held now moved anything. */
type Before = Map<string, number>

export interface Nudge {
  /** Call on key down, before the editor moves. */
  down(event: KeyboardEvent, api: ExcalidrawImperativeAPI | null): void
  /** Call on key up. A held key moves many times and is one step. */
  up(event: KeyboardEvent, engine: Engine, api: ExcalidrawImperativeAPI | null): void
  /** Ends the nudge in progress; call on blur, where its key up never arrives. */
  end(engine: Engine, api: ExcalidrawImperativeAPI | null): void
}

/** In a text field the arrows move the caret. */
const moves = (event: KeyboardEvent): boolean =>
  event.key.startsWith('Arrow') &&
  !(event.target instanceof Element && event.target.closest('input, textarea, [contenteditable]'))

export function createNudge(): Nudge {
  let before: Before | null = null
  const end: Nudge['end'] = (engine, api) => {
    if (api === null || before === null) return
    const since = before
    before = null
    let moved = false
    // The store compares what it is handed with the live scene, which already holds the move: only a higher
    // version is a change to it.
    const elements = api.getSceneElementsIncludingDeleted().map((element) => {
      const version = since.get(element.id)
      if (version === undefined || version === element.version) return element
      moved = true
      return engine.newElementWith(element, {}, true)
    })
    if (moved) api.updateScene({ elements, captureUpdate: engine.CaptureUpdateAction.IMMEDIATELY })
  }
  return {
    end,
    down(event, api) {
      if (api === null || before !== null || !moves(event)) return
      before = new Map(api.getSceneElements().map((element) => [element.id, element.version]))
    },
    up(event, engine, api) {
      if (event.key.startsWith('Arrow')) end(engine, api)
    },
  }
}
