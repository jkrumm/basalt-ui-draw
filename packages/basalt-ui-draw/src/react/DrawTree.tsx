// The drawings as a tree a person edits in place: create, rename (F2), move (drag or "Move to..."), delete to
// the trash. The tree is basalt-ui's; this file only wires its edit handlers to the actions.

import { Tree } from 'basalt-ui/ui/tree'
import type { ReactElement } from 'react'
import { useDrawActions, useDrawList } from './actions.js'
import { useDraw } from './DrawProvider.js'
import { buildTree } from './tree-model.js'
import type { DrawNode } from './tree-model.js'

export interface DrawTreeProps {
  /** The open drawing's id. */
  active?: string | undefined
  onActiveChange?: ((id: string) => void) | undefined
}

const noNodes: DrawNode[] = []

export function DrawTree(props: DrawTreeProps): ReactElement {
  const { active, onActiveChange } = props
  const { hrefFor, prefs } = useDraw()
  const { listing, sessionFolders } = useDrawList()
  const actions = useDrawActions()
  const items = listing === null ? noNodes : buildTree(listing, sessionFolders)

  return (
    <Tree
      label="Drawings"
      items={items}
      itemLabel={(node) => node.name}
      itemChildren={(node) => node.children}
      itemHref={(node) => (node.kind === 'drawing' ? hrefFor(node.id) : undefined)}
      active={active}
      onActiveChange={onActiveChange}
      prefs={prefs}
      selection="multiple"
      header
      edit={{
        rename: (node, name) => void actions.rename(node.id, name),
        create: ({ parent, kind }) =>
          kind === 'folder'
            ? actions.createFolder({ parent: parent?.id ?? '' })
            : actions.create({ folder: parent?.id ?? '' }),
        move: ({ ids, parent }) => void actions.move(ids, parent ?? ''),
        remove: (nodes) => void actions.trash(nodes.map((node) => node.id)),
      }}
    />
  )
}
