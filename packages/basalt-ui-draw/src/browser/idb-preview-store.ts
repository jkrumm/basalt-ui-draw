// The thumbnails of the drawings an IndexedDB workspace holds, in a database of their own, so the workspace's
// schema does not move. One row per drawing id, the newest rev alone; a preview is found by rev, which is a digest of
// the content, so a renamed or moved drawing keeps its picture.

import { base64 } from '../core/base64.js'
import type { PreviewFormat } from '../core/preview.js'
import type { DrawingId, Rev } from '../core/workspace.js'
import { request } from './idb-request.js'

export interface IdbPreviewStoreOptions {
  /** The database name; its own, not the workspace's. */
  name?: string
  /** The IndexedDB factory; defaults to the global one. */
  indexedDB?: IDBFactory
}

/** What `DrawProvider` takes as `previews`. */
export interface IdbPreviewStore {
  get(id: DrawingId, rev: Rev): Promise<{ url: string; format: PreviewFormat } | undefined>
  put(id: DrawingId, rev: Rev, blob: Blob, format: PreviewFormat): Promise<void>
  /** Called after every `put` of this store. */
  subscribe(listener: () => void): () => void
  /** Closes the database. */
  close(): void
}

interface PreviewRow {
  id: DrawingId
  rev: Rev
  /** A `data:` URL: nothing to revoke, and it reads the same after a reload. */
  url: string
  format: PreviewFormat
}

const STORE = 'previews'
const BY_REV = 'by-rev'

function committed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.addEventListener('complete', () => resolve())
    transaction.addEventListener('abort', () => reject(transaction.error))
  })
}

async function dataUrl(blob: Blob): Promise<string> {
  return `data:${blob.type};base64,${base64(new Uint8Array(await blob.arrayBuffer()))}`
}

export function createIdbPreviewStore(options: IdbPreviewStoreOptions = {}): IdbPreviewStore {
  const name = options.name ?? 'basalt-ui-draw-previews'
  const listeners = new Set<() => void>()
  let opening: Promise<IDBDatabase> | undefined

  const open = (): Promise<IDBDatabase> => {
    opening ??= (async () => {
      const source = (options.indexedDB ?? indexedDB).open(name, 1)
      source.addEventListener('upgradeneeded', () => {
        source.result.createObjectStore(STORE, { keyPath: 'id' }).createIndex(BY_REV, 'rev')
      })
      const database = await request(source)
      // a deleted or closed database is opened again by the next call
      database.addEventListener('versionchange', () => {
        database.close()
        opening = undefined
      })
      database.addEventListener('close', () => (opening = undefined))
      return database
    })().catch((error: unknown) => {
      opening = undefined // the next call tries again
      throw error
    })
    return opening
  }

  return {
    async get(_id, rev) {
      const database = await open()
      const index = database.transaction(STORE).objectStore(STORE).index(BY_REV)
      const row = (await request(index.get(rev))) as PreviewRow | undefined
      return row === undefined ? undefined : { url: row.url, format: row.format }
    },
    async put(id, rev, blob, format) {
      const row: PreviewRow = { id, rev, url: await dataUrl(blob), format }
      const database = await open()
      const transaction = database.transaction(STORE, 'readwrite')
      transaction.objectStore(STORE).put(row)
      await committed(transaction)
      for (const listener of listeners) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    close() {
      void opening?.then((database) => database.close())
      opening = undefined
    },
  }
}
