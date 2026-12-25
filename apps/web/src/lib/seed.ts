import type { Workspace } from 'basalt-ui-draw/core'
import { sampleDrawings } from '../samples'

/** The flag that keeps the samples from coming back once a person deleted them. */
export const SEEDED_KEY = 'basalt-ui-draw:seeded'

/** The part of `Storage` this file reads and writes. */
export type SeedStorage = Pick<Storage, 'getItem' | 'setItem'>

/**
 * On the first visit of a browser with no drawing, stores the three samples and sets the flag; else does nothing.
 * It runs before the first render, so it never rejects: a browser that blocks or breaks its storage still gets the
 * app. `storage` is a getter because reading `localStorage` itself can throw.
 */
export async function seedIfFirstVisit(
  workspace: Workspace,
  storage: () => SeedStorage,
): Promise<void> {
  try {
    const flags = storage()
    if (flags.getItem(SEEDED_KEY) !== null) return
    const { drawings } = await workspace.list()
    if (drawings.length > 0) return
    for (const { id, doc } of sampleDrawings()) await workspace.save(id, doc, null)
    flags.setItem(SEEDED_KEY, '1')
  } catch (error) {
    console.error('the sample drawings were not stored', error)
  }
}
