import type { DetailsStore } from 'basalt-ui-draw/react'
import type { Workspace } from 'basalt-ui-draw/core'

/**
 * The browser store's `details` seam: it reads a drawing and counts the elements that are not deleted. A drawing
 * that cannot be read has no details, so its card shows none. There is no summary; the public server has none yet.
 */
export function browserDetails(workspace: Workspace): DetailsStore {
  return {
    async get(id) {
      const { doc } = await workspace.read(id)
      const live = doc.elements.filter((element) => element.isDeleted !== true)
      return { elements: live.length }
    },
  }
}
