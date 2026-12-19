// What changed between a revision and the drawing as it is now, told by element id and `version` (every writer
// bumps it, D8). A deleted element counts as absent.

import type { DrawingFile } from '../../core/index.js'

export interface DiffCounts {
  added: number
  changed: number
  removed: number
}

const visible = (doc: DrawingFile): Map<string, number> =>
  new Map(
    doc.elements
      .filter((element) => !element.isDeleted)
      .map((element) => [element.id, element.version]),
  )

/** From `revision` to `current`: what was added since, changed since and removed since. */
export function diffCounts(revision: DrawingFile, current: DrawingFile): DiffCounts {
  const before = visible(revision)
  const after = visible(current)
  let added = 0
  let changed = 0
  for (const [id, version] of after) {
    const was = before.get(id)
    if (was === undefined) added += 1
    else if (was !== version) changed += 1
  }
  const removed = [...before.keys()].filter((id) => !after.has(id)).length
  return { added, changed, removed }
}

export const formatCounts = ({ added, changed, removed }: DiffCounts): string =>
  `+${added} added, ~${changed} changed, -${removed} removed`
