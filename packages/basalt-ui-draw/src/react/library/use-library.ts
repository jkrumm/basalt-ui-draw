// The shape library: the shipped basalt set plus the user's own shapes. The set comes from data
// (`scripts/gen-library.ts` writes it); only the user's items are stored, on this device unless the
// `DrawProvider` has another `storage`.

import { persisted, useControl } from 'basalt-ui'
import type { Persisted, StorageLike } from 'basalt-ui'
import type {
  ExcalidrawImperativeAPI,
  LibraryItem,
  LibraryItems,
} from '@excalidraw/excalidraw/types'
import { useEffect, useState } from 'react'
import type { CanvasProps } from '../canvas/extensions.js'
import { useDraw } from '../DrawProvider.js'
import architecture from './basalt-architecture.json' with { type: 'json' }

/** The id prefix of a shipped item: it is never stored as the user's own. */
export const BASALT_PREFIX = 'basalt:'

/** The shipped set, in the order the library shows it. */
export const BASALT_LIBRARY = architecture.libraryItems as unknown as LibraryItems

const isItem = (value: unknown): value is LibraryItem =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as LibraryItem).id === 'string' &&
  Array.isArray((value as LibraryItem).elements)

function libraryStore(storage: StorageLike | undefined): Persisted<LibraryItems> {
  return persisted<LibraryItems>('draw:library', {
    version: 1,
    initial: [],
    schema: {
      '~standard': {
        validate: (value) =>
          Array.isArray(value) && value.every(isItem)
            ? { value }
            : { issues: [{ message: 'not library items' }] },
      },
    },
    ...(storage !== undefined && { storage }),
  })
}

const withBasalt = (own: LibraryItems): LibraryItems => [...BASALT_LIBRARY, ...own]

/**
 * The editor props of the library, for `mergeCanvasProps`: the shipped set and the stored items go in with
 * `initialData`, and every change stores the user's own items. An editor that is open takes a change another
 * tab stored, so its next change does not write over it. Call it inside a `DrawProvider`.
 */
export function useLibrary(): CanvasProps {
  const { storage } = useDraw()
  const store = libraryStore(storage)
  const [own] = useControl(store)
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null)

  useEffect(() => {
    if (api === null) return
    return store.subscribe(() => {
      if (store.origin() !== 'storage' || api.isDestroyed) return
      void api.updateLibrary({ libraryItems: withBasalt(store.get()), merge: false })
    })
  }, [api, store])

  return {
    initialData: { libraryItems: withBasalt(own) },
    onLibraryChange: (items) =>
      store.set(items.filter((item) => !item.id.startsWith(BASALT_PREFIX))),
    onInitialize: setApi,
  }
}
