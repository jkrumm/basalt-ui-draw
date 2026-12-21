// Which folders this device's tree shows. The provider's `folders` is the host's choice; a person who wants the
// whole tree switches this device to it, and back. The home reads the provider's value alone.

import { persisted, useControl } from 'basalt-ui'
import type { StorageLike } from 'basalt-ui'
import { useDraw } from './draw-context.js'
import type { FoldersMode } from './tree-model.js'

interface TreeFoldersState {
  /** True when this device shows every folder from the root, whatever the provider says. */
  showAll: boolean
}

function treeFoldersStore(storage: StorageLike | undefined) {
  return persisted<TreeFoldersState>('draw:tree-folders', {
    version: 1,
    initial: { showAll: false },
    ...(storage !== undefined && { storage }),
  })
}

export interface TreeFolders {
  /** What the tree shows now: the provider's mode, or `all` after this device switched. */
  mode: FoldersMode
  /** True when the provider asks for `with-drawings`: the switch is offered only then. */
  restricted: boolean
  showAll: boolean
  setShowAll(next: boolean): void
}

export function useTreeFolders(): TreeFolders {
  const { folders, storage } = useDraw()
  const [state, setState] = useControl(treeFoldersStore(storage))
  const restricted = folders === 'with-drawings'
  return {
    mode: restricted && !state.showAll ? 'with-drawings' : 'all',
    restricted,
    showAll: state.showAll,
    setShowAll: (showAll) => setState({ showAll }),
  }
}
