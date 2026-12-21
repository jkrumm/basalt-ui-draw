// The note card's two places in the editor: the props that make the editor draw it, and the scene change that
// puts one on the canvas. A card is an embeddable element, because the editor has no element type a host defines.

import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { createElement, useMemo } from 'react'
import type { Engine } from '../canvas/engine.js'
import type { CanvasProps } from '../canvas/extensions.js'
import { NoteCard } from '../NoteCard.js'
import type { NoteHost } from './notes.js'

export const NOTE_LINK_PREFIX = 'note:'
export const CARD_WIDTH = 360
export const CARD_HEIGHT = 240

export const noteLink = (noteId: string): string => `${NOTE_LINK_PREFIX}${noteId}`

/** The id in a `note:` link, or `undefined` for any other link. */
export function noteIdOfLink(link: string | null | undefined): string | undefined {
  return link?.startsWith(NOTE_LINK_PREFIX) === true
    ? link.slice(NOTE_LINK_PREFIX.length)
    : undefined
}

/** The id of the note an element's card shows, or `undefined` when the element is no note card. */
export function noteIdOf(element: {
  type: string
  customData?: Record<string, unknown> | undefined
}): string | undefined {
  if (element.type !== 'embeddable') return undefined
  const id = element.customData?.['noteId']
  return typeof id === 'string' ? id : undefined
}

/**
 * The editor props of a note card, for `mergeCanvasProps`. A `note:` link is a valid embed and an element
 * with a note id draws the card; any other element returns null, so a plain URL embed draws as it does
 * without these props. A `note:` link opens through the host and never as a browser address; any other link
 * is the editor's.
 */
export function noteCardProps(host: NoteHost | undefined): CanvasProps {
  return {
    validateEmbeddable: (link: string) => (link.startsWith(NOTE_LINK_PREFIX) ? true : undefined),
    onLinkOpen: (element, event) => {
      const noteId = noteIdOfLink(element.link)
      if (noteId === undefined) return
      event.preventDefault()
      host?.open(noteId)
    },
    renderEmbeddable: (element) => {
      const noteId = noteIdOf(element)
      if (noteId === undefined) return null
      return createElement(NoteCard, { key: element.id, noteId, host })
    },
  }
}

export function useNoteCardProps(host: NoteHost | undefined): CanvasProps {
  return useMemo(() => noteCardProps(host), [host])
}

/** What the insert needs of the editor module: it is loaded by now, since an editor is open. */
export type InsertEngine = Pick<Engine, 'convertToExcalidrawElements' | 'CaptureUpdateAction'>

type Skeleton = NonNullable<Parameters<InsertEngine['convertToExcalidrawElements']>[0]>[number]

/** One note card at the centre of the viewport, selected. Returns its element id. */
export function insertNoteCard(input: {
  api: ExcalidrawImperativeAPI
  noteId: string
  engine: InsertEngine
}): string {
  const { api, noteId, engine } = input
  const app = api.getAppState()
  const zoom = app.zoom.value
  const centreX = app.width / 2 / zoom - app.scrollX
  const centreY = app.height / 2 / zoom - app.scrollY
  const skeleton = {
    type: 'embeddable',
    x: centreX - CARD_WIDTH / 2,
    y: centreY - CARD_HEIGHT / 2,
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    link: noteLink(noteId),
    customData: { noteId },
  } as unknown as Skeleton
  const created = engine.convertToExcalidrawElements([skeleton])
  const card = created[0]
  if (card === undefined) throw new Error('the editor made no element for the note card')
  api.updateScene({
    elements: [...api.getSceneElementsIncludingDeleted(), ...created],
    appState: { selectedElementIds: { [card.id]: true } },
    captureUpdate: engine.CaptureUpdateAction.IMMEDIATELY,
  })
  return card.id
}
