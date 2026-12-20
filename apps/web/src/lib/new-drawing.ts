import { notify } from 'basalt-ui'
import { uniqueName, withExtension } from 'basalt-ui-draw/react'
import type { DrawingFile, DrawingId, Workspace } from 'basalt-ui-draw/core'

/**
 * Stores `doc` as a new drawing at the top of the workspace, named `name` (a number is added when it is taken), and
 * returns its id; `undefined` after a toast when it could not be stored. An import and a template both end here.
 */
export async function saveAsNew(
  workspace: Workspace,
  doc: DrawingFile,
  name: string,
): Promise<DrawingId | undefined> {
  try {
    const { drawings } = await workspace.list()
    const taken = new Set(drawings.map((entry) => entry.id))
    const id = withExtension(uniqueName(name, (candidate) => taken.has(withExtension(candidate))))
    const result = await workspace.save(id, doc, null)
    if (!result.ok) throw new Error(`"${id}" exists already`)
    return id
  } catch (error) {
    notify('error', {
      message: `Could not create "${name}": ${error instanceof Error ? error.message : String(error)}`,
    })
    return undefined
  }
}
