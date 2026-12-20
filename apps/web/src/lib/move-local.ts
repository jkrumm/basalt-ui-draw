/**
 * The browser's drawings into the account, and when to offer it. Nothing here deletes a drawing.
 */
import { serialiseDrawing } from 'basalt-ui-draw/core'
import type { DrawingId, Workspace } from 'basalt-ui-draw/core'
import { isUntouchedSample } from '../samples'

export type MoveFailure = { id: DrawingId; message: string }

export type MoveResult = { moved: DrawingId[]; failed: MoveFailure[] }

/**
 * The drawings of `local` worth offering, in path order: a sample nobody changed is not theirs, and every browser has
 * its own copy, which would collide with the one another device moved. One that does not read stays, to be reported.
 */
export async function drawingsToMove(local: Workspace): Promise<DrawingId[]> {
  const { drawings } = await local.list()
  const ids: DrawingId[] = []
  for (const { id } of drawings) {
    const doc = await local.read(id).then(
      (read) => read.doc,
      () => undefined,
    )
    if (doc === undefined || !isUntouchedSample(id, doc)) ids.push(id)
  }
  return ids.toSorted()
}

/**
 * Copies every drawing of `local` into `remote` under its own path, one at a time and in path order, the untouched samples left out. A failure is
 * collected and the rest are still copied. A drawing the account already holds unchanged counts as moved.
 */
export async function moveLocalToAccount(
  local: Workspace,
  remote: Workspace,
  onProgress?: (done: number, total: number) => void,
): Promise<MoveResult> {
  const ids = await drawingsToMove(local)
  const result: MoveResult = { moved: [], failed: [] }
  for (const [index, id] of ids.entries()) {
    try {
      const { doc } = await local.read(id)
      const saved = await remote.save(id, doc, null)
      if (saved.ok || serialiseDrawing(saved.conflict.doc) === serialiseDrawing(doc)) {
        result.moved.push(id)
      } else {
        result.failed.push({ id, message: 'The account already has another drawing here.' })
      }
    } catch (error) {
      result.failed.push({ id, message: error instanceof Error ? error.message : String(error) })
    }
    onProgress?.(index + 1, ids.length)
  }
  return result
}

/** The part of `Storage` the offer remembers itself in. */
export type OfferStorage = Pick<Storage, 'getItem' | 'setItem'>

type Offered = { id: string; sessionId: string }

const settledKey = (userId: string) => `basalt-ui-draw:moved:${userId}`
const laterKey = (userId: string) => `basalt-ui-draw:move-later:${userId}`

export function shouldOffer(storage: OfferStorage, user: Offered): boolean {
  return (
    storage.getItem(settledKey(user.id)) === null &&
    storage.getItem(laterKey(user.id)) !== user.sessionId
  )
}

/** Moved, or refused for good. */
export function neverOffer(storage: OfferStorage, user: Offered): void {
  storage.setItem(settledKey(user.id), '1')
}

export function offerAtNextSignIn(storage: OfferStorage, user: Offered): void {
  storage.setItem(laterKey(user.id), user.sessionId)
}
