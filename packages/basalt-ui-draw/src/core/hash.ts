// A cheap fingerprint of a scene for autosave: Excalidraw's onChange fires on every render, so compare
// 14 characters instead of the whole file. Pure JavaScript, no crypto.
import type { DrawingFile } from './format.js'

/** cyrb53 (public domain) over UTF-16 code units: 53 bits as a number. */
function cyrb53(text: string, seed = 0): number {
  let h1 = 0xdeadbeef ^ seed
  let h2 = 0x41c6ce57 ^ seed
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ code, 2654435761)
    h2 = Math.imul(h2 ^ code, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507)
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507)
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return 4294967296 * (2097151 & h2) + (h1 >>> 0)
}

/** 28 hex characters of a text, for an id that follows its content: no crypto, so it also works over plain http. */
export function hashText(text: string): string {
  return [0, 1].map((seed) => cyrb53(text, seed).toString(16).padStart(14, '0')).join('')
}

/**
 * 14 hex characters over each element's id, version, versionNonce and deleted flag, and the file ids.
 * Nothing else is read, so a change of `appState` does not move it.
 */
export function sceneHash(doc: DrawingFile): string {
  const elements = doc.elements
    .map((e) => `${e.id}:${e.version}:${e.versionNonce}:${e.isDeleted ? 1 : 0}`)
    .join(';')
  const files = Object.keys(doc.files ?? {})
    .toSorted()
    .join(',')
  return cyrb53(`${elements}|${files}`).toString(16).padStart(14, '0')
}
