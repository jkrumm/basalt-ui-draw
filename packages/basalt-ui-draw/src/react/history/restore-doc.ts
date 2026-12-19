// A restore is an ordinary save of the old state under new versions. Saving the old revision unchanged would show
// nothing on an open canvas: `reconcileElements` keeps the higher version, and an element the old revision lacks
// would come back from the canvas unless a tombstone says it is deleted.

import type { DrawingElement, DrawingFile } from '../../core/index.js'

const nonce = (): number => Math.floor(Math.random() * 2 ** 31)

/**
 * `old` written over `current`: every element of either has a version above both, those only in `current` are
 * deleted, and the files of both are kept. The page settings (`appState`) stay `current`'s.
 */
export function restoreDoc(current: DrawingFile, old: DrawingFile): DrawingFile {
  const now = new Map(current.elements.map((element) => [element.id, element]))
  const restored: DrawingElement[] = old.elements.map((element) => {
    const version = Math.max(element.version, now.get(element.id)?.version ?? 0) + 1
    now.delete(element.id)
    return { ...element, version, versionNonce: nonce() }
  })
  const removed = [...now.values()].map((element) => ({
    ...element,
    isDeleted: true,
    version: element.version + 1,
    versionNonce: nonce(),
  }))
  return {
    ...current,
    elements: [...restored, ...removed],
    files: { ...old.files, ...current.files },
  }
}
