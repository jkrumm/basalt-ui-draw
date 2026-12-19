import type { Workspace } from 'basalt-ui-draw/core'
import { sampleDrawings } from '../samples'

/** The flag that keeps the samples from coming back once a person deleted them. */
export const SEEDED_KEY = 'basalt-ui-draw:seeded'

/** The part of `Storage` this file reads and writes. */
export type SeedStorage = Pick<Storage, 'getItem' | 'setItem'>

/** On the first visit of a browser with no drawing, stores the three samples and sets the flag; else does nothing. */
export async function seedIfFirstVisit(workspace: Workspace, storage: SeedStorage): Promise<void> {
  if (storage.getItem(SEEDED_KEY) !== null) return
  const { drawings } = await workspace.list()
  if (drawings.length > 0) return
  for (const { id, doc } of sampleDrawings()) await workspace.save(id, doc, null)
  storage.setItem(SEEDED_KEY, '1')
}
