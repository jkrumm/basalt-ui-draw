// The home page's controls over the stores the inline toolbar uses: the filter text (in the draw session), the
// sort and the view (remembered on the device) and the way to start a drawing. A host that draws the controls
// in its own page bar (`DrawHome toolbar="none"`) reads and writes them here.

import { notify, persisted, useControl } from 'basalt-ui'
import type { StorageLike } from 'basalt-ui'
import { useSyncExternalStore } from 'react'
import type { DrawingId } from '../../core/index.js'
import { useDrawActions } from '../actions.js'
import { defaultFolderOf } from '../tree-model.js'
import { useDraw } from '../draw-context.js'

export type HomeSort = 'modified' | 'name'
export type HomeViewMode = 'grid' | 'list'

interface HomeState {
  sort: HomeSort
  view: HomeViewMode
}

const initialHome: HomeState = { sort: 'modified', view: 'grid' }

function homeStore(storage: StorageLike | undefined) {
  return persisted<HomeState>('draw:home', {
    version: 1,
    initial: initialHome,
    ...(storage !== undefined && { storage }),
  })
}

export interface DrawHomeControls {
  /** The filter text; the page narrows the drawings to the names that hold it. */
  query: string
  setQuery(query: string): void
  /** The order of the grid; the table's column headers sort it in list view. */
  sort: HomeSort
  setSort(sort: HomeSort): void
  view: HomeViewMode
  setView(view: HomeViewMode): void
  /**
   * Makes an empty drawing at the top (beside the others under `folders="with-drawings"`) and resolves its id, or `undefined` when it could not be made (a toast
   * says why). The host opens it.
   */
  create(): Promise<DrawingId | undefined>
}

/** The controls of the home page; call it under a `DrawProvider`. */
export function useDrawHomeControls(): DrawHomeControls {
  const { session, storage, workspace, folders } = useDraw()
  const actions = useDrawActions()
  const [home, setHome] = useControl(homeStore(storage))
  const query = useSyncExternalStore(
    session.filter.subscribe,
    session.filter.get,
    session.filter.get,
  )
  return {
    query,
    setQuery: session.filter.set,
    sort: home.sort,
    setSort: (sort) => setHome((old) => ({ ...old, sort })),
    view: home.view,
    setView: (view) => setHome((old) => ({ ...old, view })),
    create: async () => {
      try {
        const folder = folders === 'with-drawings' ? defaultFolderOf(await workspace.list()) : ''
        return await actions.create({ folder })
      } catch (error) {
        notify('error', {
          message: `Could not create a drawing: ${error instanceof Error ? error.message : String(error)}`,
        })
        return undefined
      }
    },
  }
}
