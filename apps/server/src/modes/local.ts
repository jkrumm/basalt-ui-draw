/** Local mode: one folder of drawings, no sign-in. */
import { createFsWorkspace } from 'basalt-ui-draw/node'
import type { FsWorkspace } from 'basalt-ui-draw/node'
import { mkdir } from 'node:fs/promises'

export type LocalMode = {
  readonly workspace: FsWorkspace
  close(): void
}

export async function bootLocal(drawDir: string): Promise<LocalMode> {
  await mkdir(drawDir, { recursive: true })
  const workspace = createFsWorkspace({ root: drawDir })
  return { workspace, close: () => workspace.close() }
}
