/**
 * Where the objects of hosted mode are, below the object store's prefix. Everything of one account sits under its
 * two account prefixes, so deleting an account is a listing of both.
 */
import { revOf } from 'basalt-ui-draw/core'
import type { PreviewFormat, PreviewType } from 'basalt-ui-draw/core'
import { randomBytes } from 'node:crypto'
import type { ObjectStore } from './object-store.ts'

export const DRAWINGS = 'drawings/'
export const PREVIEWS = 'previews/'

export const drawingsOf = (accountId: string) => `${DRAWINGS}${accountId}/`
export const previewsOf = (accountId: string) => `${PREVIEWS}${accountId}/`

/** A new key every time: two writers on one base rev never overwrite each other before the row decides. */
export const drawingKey = (accountId: string, uid: string) =>
  `${drawingsOf(accountId)}${uid}/${randomBytes(4).toString('hex')}.excalidraw`

/** The folder of one drawing id's previews. */
export const previewFolder = async (accountId: string, id: string) =>
  `${previewsOf(accountId)}${await revOf(id)}/`

const PREVIEW_EXTENSION: Record<PreviewType, 'png' | 'svg'> = {
  'image/png': 'png',
  'image/svg+xml': 'svg',
}

/** The end of a preview's key. Format 2 is named in it, so the object store needs no place for the format. */
export const previewSuffix = (type: PreviewType, format: PreviewFormat) =>
  `${format === 2 ? '.f2' : ''}.${PREVIEW_EXTENSION[type]}`

/** The rev or scene hash a preview's key was made from. */
export const previewName = (key: string) => key.slice(key.lastIndexOf('/') + 1).split('.')[0] ?? ''

const BATCH = 20

/** Deletes a few at a time; the first failure is thrown after its batch. */
export async function deleteAll(objects: ObjectStore, keys: readonly string[]): Promise<void> {
  for (let index = 0; index < keys.length; index += BATCH) {
    await Promise.all(keys.slice(index, index + BATCH).map((key) => objects.delete(key)))
  }
}

/** Cleanup after a write that is already decided: a leftover is the sweep's to remove. */
export async function discard(objects: ObjectStore, keys: readonly string[]): Promise<void> {
  await Promise.allSettled(keys.map((key) => objects.delete(key)))
}
