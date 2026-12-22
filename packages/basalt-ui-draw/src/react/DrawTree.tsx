// The drawings as a tree a person edits in place: create, rename (F2), move (drag or "Move to..."), delete to
// the trash. The tree is basalt-ui's; this file only wires its edit handlers to the actions. Where the provider
// asks for `with-drawings` the tree is the folder every drawing shares, and a button under it shows the rest.

import { Folders } from 'lucide-react'
import { Tree } from 'basalt-ui/ui/tree'
import { Button } from 'basalt-ui/ui/button'
import type { ReactElement } from 'react'
import { useDrawActions, useDrawList } from './actions.js'
import { useDraw } from './DrawProvider.js'
import { useTreeFolders } from './tree-folders.js'
import { buildTree, countFolders, defaultFolderOf, startLabel, startTooltip } from './tree-model.js'
import type { DrawNode } from './tree-model.js'

export interface DrawTreeProps {
  /** The open drawing's id. */
  active?: string | undefined
  /** Called when a node becomes the open one, and with the id of a drawing made from the tree. */
  onActiveChange?: ((id: string) => void) | undefined
}

const noNodes: DrawNode[] = []

export function DrawTree(props: DrawTreeProps): ReactElement {
  const { active, onActiveChange } = props
  const { hrefFor, prefs } = useDraw()
  const { listing, sessionFolders } = useDrawList()
  const actions = useDrawActions()
  const folders = useTreeFolders()
  const narrowed = folders.mode === 'with-drawings'
  const start = narrowed && listing !== null ? defaultFolderOf(listing) : ''
  const items = listing === null ? noNodes : buildTree(listing, sessionFolders, folders.mode)
  // A folder's activation is no drawing: only a drawing the listing holds reaches the host.
  const opened = (id: string): void => {
    if (listing?.drawings.some((entry) => entry.id === id)) onActiveChange?.(id)
  }
  // What switching to the full tree would add: the folders of the full tree this one does not draw.
  const hidden =
    narrowed && listing !== null
      ? countFolders(buildTree(listing, sessionFolders)) - countFolders(items)
      : 0
  const toggle =
    folders.restricted && listing !== null && (folders.showAll || hidden > 0) ? (
      <Button variant="ghost" size="sm" onClick={() => folders.setShowAll(!folders.showAll)}>
        <Folders />
        <span className="text-xs">
          {folders.showAll
            ? 'Show only folders with drawings'
            : `Show all folders (${hidden} hidden)`}
        </span>
      </Button>
    ) : null

  const tree = (
    <Tree
      label={startLabel(start)}
      labelTooltip={startTooltip(start)}
      items={items}
      itemLabel={(node) => node.name}
      itemChildren={(node) => node.children}
      itemHref={(node) => (node.kind === 'drawing' ? hrefFor(node.id) : undefined)}
      active={active}
      onActiveChange={onActiveChange === undefined ? undefined : opened}
      prefs={prefs}
      selection="multiple"
      header
      {...(toggle !== null && { className: 'flex-1 self-stretch' })}
      edit={{
        rename: (node, name) => void actions.rename(node.id, name),
        create: async ({ parent, kind }) => {
          if (kind === 'folder') return actions.createFolder({ parent: parent?.id ?? start })
          const id = await actions.create({ folder: parent?.id ?? start })
          if (id !== undefined) onActiveChange?.(id)
          return id
        },
        move: ({ ids, parent }) => void actions.move(ids, parent ?? start),
        remove: (nodes) => void actions.trash(nodes.map((node) => node.id)),
      }}
    />
  )
  if (toggle === null) return tree
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col items-start gap-1">
      {tree}
      {toggle}
    </div>
  )
}
