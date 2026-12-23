// What a save writes over a stored drawing. The editor serialises its own form of everything: its page as `source`,
// its short `appState`, and every element with the fields it restores (`link: null`, `boundElements: []`), while
// other writers' fields (the Obsidian plugin's `rawText`) are lost. A save keeps what the edit did not touch, so a
// file's diff is the elements that changed.

import { isDefaultPage } from '../theme/page.js'
import type { DrawingElement, DrawingFile } from '../../core/index.js'

/** The page settings a person can change in the editor, each with what the editor writes when nobody did. */
const SETTINGS: Record<string, (value: unknown) => boolean> = {
  viewBackgroundColor: isDefaultPage,
  gridSize: (value) => value === 20,
  gridStep: (value) => value === 5,
  gridModeEnabled: (value) => value === false,
  lockedMultiSelections: (value) => isRecord(value) && Object.keys(value).length === 0,
}

const BOOKKEEPING = new Set(['version', 'versionNonce', 'updated'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** `null`, an empty array or no key at all: the ways a field says it holds nothing. */
const isEmpty = (value: unknown): boolean =>
  value === undefined || value === null || (Array.isArray(value) && value.length === 0)

/**
 * Whether the editor only added the `index` the stored element lacks: it does that as it loads such a file and raises
 * the version with it, which is no edit. Anywhere else a raised version is stored, or a later patch from
 * the stored one would lose the merge against the editor that holds the higher.
 */
function loadedOnly(before: DrawingElement, merged: DrawingElement): boolean {
  if ('index' in before || !('index' in merged)) return false
  return Object.keys(merged).every(
    (key) =>
      BOOKKEEPING.has(key) ||
      key === 'index' ||
      JSON.stringify(merged[key]) === JSON.stringify(before[key]),
  )
}

/** A changed element: the stored keys in their order with the editor's values; its new keys follow. */
function changedElement(before: DrawingElement, after: DrawingElement): DrawingElement {
  const out: Record<string, unknown> = { ...before }
  for (const [key, value] of Object.entries(after)) {
    // nothing for nothing: the stored field stays as it is, and an absent one is not added
    if (isEmpty(value) && isEmpty(before[key])) continue
    out[key] = value
  }
  // the Obsidian plugin's source text of a text element: it follows the text the editor holds
  if ('rawText' in before) {
    const text = after['originalText'] ?? after['text']
    if (text !== (before['originalText'] ?? before['text'])) out['rawText'] = text
  }
  return out as DrawingElement
}

/** The editor's elements in its order; a stored deletion it does not hold stays behind the element it followed. */
function elementsOf(
  stored: readonly DrawingElement[],
  next: readonly DrawingElement[],
): DrawingElement[] {
  const byId = new Map(stored.map((element) => [element.id, element]))
  const out = next.map((element) => {
    const before = byId.get(element.id)
    if (before === undefined) return element
    if (before.version === element.version && before.versionNonce === element.versionNonce)
      return before
    const merged = changedElement(before, element)
    return loadedOnly(before, merged) ? before : merged
  })
  const held = new Set(next.map((element) => element.id))
  let previous: string | undefined
  for (const element of stored) {
    if (element.isDeleted && !held.has(element.id)) {
      const at = previous === undefined ? 0 : out.findIndex((e) => e.id === previous) + 1
      out.splice(at, 0, element)
    }
    if (held.has(element.id) || element.isDeleted) previous = element.id
  }
  return out
}

function appStateOf(
  stored: Record<string, unknown> | undefined,
  next: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = { ...stored }
  for (const [key, isDefault] of Object.entries(SETTINGS)) {
    const value = next?.[key]
    if (value === undefined) continue
    if ((out[key] === undefined || out[key] === null) && isDefault(value)) continue
    out[key] = value
  }
  return stored === undefined && Object.keys(out).length === 0 ? undefined : out
}

/** An image's entry never changes under its id, so the stored one stays; one no element used is not the edit's. */
function filesOf(stored: DrawingFile, next: DrawingFile): DrawingFile['files'] {
  const used = new Set(stored.elements.map((element) => element['fileId']))
  const out: NonNullable<DrawingFile['files']> = {}
  for (const [id, entry] of Object.entries(stored.files ?? {})) {
    if (next.files?.[id] !== undefined || !used.has(id)) out[id] = entry
  }
  for (const [id, entry] of Object.entries(next.files ?? {})) out[id] ??= entry
  return stored.files === undefined && Object.keys(out).length === 0 ? undefined : out
}

/**
 * `next`, the document the editor serialised, written in the form of `stored`, the one it replaces: its top-level
 * keys and their order, its `source`, its `appState` but for what a person can change, every element whose
 * `version` and `versionNonce` did not move exactly as it was, and a changed one without new empty fields.
 */
export function keepStoredForm(stored: DrawingFile, next: DrawingFile): DrawingFile {
  const out: DrawingFile = { ...stored, elements: elementsOf(stored.elements, next.elements) }
  const appState = appStateOf(stored.appState, next.appState)
  if (appState !== undefined) out.appState = appState
  const files = filesOf(stored, next)
  if (files !== undefined) out.files = files
  return out
}
