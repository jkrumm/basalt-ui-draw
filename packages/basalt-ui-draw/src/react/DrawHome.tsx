// The home page: every drawing as a grid of previews or as a table, with the favourites and the recently
// opened above, a filter by name and the way to start a new one. The host draws the page around it and
// navigates when `onOpen` says which drawing was chosen; the cards and names are links of their own.

import { Pencil, Plus, Search } from 'lucide-react'
import { ControlHome } from 'basalt-ui/controls'
import { CardGrid, EmptyState, Section } from 'basalt-ui/page'
import { col, DataTable, useDataTable } from 'basalt-ui/table'
import { Button } from 'basalt-ui/ui/button'
import { Dialog, DialogContent } from 'basalt-ui/ui/dialog'
import { RecentList } from 'basalt-ui/ui/document-list'
import { Input } from 'basalt-ui/ui/input'
import { Segmented } from 'basalt-ui/ui/segmented'
import { Skeleton } from 'basalt-ui/ui/skeleton'
import { useState } from 'react'
import type { FormEvent, ReactElement } from 'react'
import type { DrawingId } from '../core/index.js'
import { useDrawActions } from './actions.js'
import { useDraw } from './DrawProvider.js'
import { DrawCard } from './home/DrawCard.js'
import { useHomeModel } from './home/use-home-model.js'
import type { HomeDrawing, HomeModel, HomeSort, HomeViewMode } from './home/use-home-model.js'

/** What the page lists: every drawing with the toolbar, or only the recently opened, or only the favourites. */
export type DrawHomeView = 'all' | 'recent' | 'favorites'

export interface DrawHomeProps {
  /** A person chose a drawing: a row of the table, the menu's Open, or the new one they made. */
  onOpen: (id: DrawingId) => void
  /** Which list the page shows; a host gives `/recent` and `/favorites` a page each. Default `all`. */
  view?: DrawHomeView | undefined
}

const SORTS: { value: HomeSort; label: string }[] = [
  { value: 'modified', label: 'Modified' },
  { value: 'name', label: 'Name' },
]

const VIEWS: { value: HomeViewMode; label: string }[] = [
  { value: 'grid', label: 'Grid' },
  { value: 'list', label: 'List' },
]

const column = col<HomeDrawing>()

interface DrawingTableProps {
  drawings: readonly HomeDrawing[]
  now: number
  onOpen: (id: DrawingId) => void
}

function DrawingTable({ drawings, now, onOpen }: DrawingTableProps): ReactElement {
  const { hrefFor } = useDraw()
  const table = useDataTable({
    id: 'draw-home',
    label: 'All drawings',
    columns: [
      column.entity('name', { header: 'Name', href: (row) => hrefFor(row.id) }),
      column.text('folder', { header: 'Folder' }),
      column.relativeTime('updatedAt', { header: 'Modified' }),
    ],
    data: drawings,
    getRowId: (row) => row.id,
    mode: { kind: 'client' },
    now,
    onRowActivate: (row) => onOpen(row.id),
  })
  return <DataTable table={table} />
}

interface RenameDialogProps {
  /** The drawing being renamed; `null` while the dialog is closed. */
  drawing: HomeDrawing | null
  onClose: () => void
  onRename: (id: DrawingId, name: string) => void
}

function RenameDialog({ drawing, onClose, onRename }: RenameDialogProps): ReactElement {
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (drawing === null) return
    const name = new FormData(event.currentTarget).get('name')
    if (typeof name === 'string') onRename(drawing.id, name)
    onClose()
  }
  return (
    <Dialog open={drawing !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent title="Rename drawing" size="sm">
        <form className="flex flex-col gap-4" onSubmit={submit}>
          <Input name="name" aria-label="Name" autoComplete="off" defaultValue={drawing?.name} />
          <div className="flex justify-end">
            <Button type="submit" variant="primary">
              <Pencil />
              Rename
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Toolbar({ model, onCreate }: { model: HomeModel; onCreate: () => void }): ReactElement {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input
        type="search"
        aria-label="Filter by name"
        autoComplete="off"
        placeholder="Filter by name"
        start={Search}
        className="max-w-xs min-w-48 flex-1"
        value={model.query}
        onChange={(event) => model.setQuery(event.currentTarget.value)}
      />
      <ControlHome home="view-mode">
        <Segmented
          aria-label="Sort by"
          options={SORTS}
          value={model.sort}
          onValueChange={model.setSort}
        />
        <Segmented
          aria-label="View"
          options={VIEWS}
          value={model.view}
          onValueChange={model.setView}
        />
      </ControlHome>
      <Button variant="primary" className="ms-auto" onClick={onCreate}>
        <Plus />
        New drawing
      </Button>
    </div>
  )
}

export function DrawHome({ onOpen, view = 'all' }: DrawHomeProps): ReactElement {
  const { hrefFor } = useDraw()
  const model = useHomeModel()
  const actions = useDrawActions()
  const [renaming, setRenaming] = useState<HomeDrawing | null>(null)

  const create = (): void => {
    void actions.create({ folder: '' }).then((id) => (id === undefined ? undefined : onOpen(id)))
  }

  if (model.status === 'loading') {
    return (
      <div aria-busy="true">
        <CardGrid min="tile">
          <Skeleton ratio={4 / 3} />
          <Skeleton ratio={4 / 3} />
          <Skeleton ratio={4 / 3} />
        </CardGrid>
      </div>
    )
  }
  if (model.status === 'failed') {
    return (
      <EmptyState
        title="The drawings did not load"
        cause="They are asked for again soon."
        action={{ label: 'Retry', onClick: model.refresh }}
      />
    )
  }
  if (model.total === 0) {
    return (
      <EmptyState
        title="No drawings yet"
        cause="Start one here; it is stored as an .excalidraw file."
        action={{ label: 'New drawing', onClick: create }}
      />
    )
  }

  const card = (drawing: HomeDrawing): ReactElement => (
    <DrawCard
      key={drawing.id}
      drawing={drawing}
      favourite={model.isFavourite(drawing.id)}
      now={model.now}
      onFavourite={() => model.toggleFavourite(drawing.id)}
      onOpen={() => onOpen(drawing.id)}
      onRename={() => setRenaming(drawing)}
      onTrash={() => void actions.trash([drawing.id])}
    />
  )

  const rename = (
    <RenameDialog
      key={renaming?.id}
      drawing={renaming}
      onClose={() => setRenaming(null)}
      onRename={(id, name) => void actions.rename(id, name)}
    />
  )

  if (view === 'favorites') {
    return (
      <div className="flex flex-col gap-6">
        {model.favourites.length === 0 ? (
          <EmptyState title="No favorites yet" cause="Star a drawing and it is listed here." />
        ) : (
          <Section title="Favorites">
            <CardGrid min="tile">{model.favourites.map(card)}</CardGrid>
          </Section>
        )}
        {rename}
      </div>
    )
  }

  if (view === 'recent') {
    return model.recent.length === 0 ? (
      <EmptyState title="Nothing opened yet" cause="The drawings you open are listed here." />
    ) : (
      <Section title="Recently opened">
        <RecentList
          label="Recently opened"
          className="max-w-regular"
          items={model.recent.map((drawing) => ({
            id: drawing.id,
            label: drawing.name,
            sub: drawing.folder ?? undefined,
            at: drawing.openedAt,
            href: hrefFor(drawing.id),
          }))}
        />
      </Section>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      <Toolbar model={model} onCreate={create} />
      {model.drawings.length === 0 ? (
        <EmptyState
          tier="section"
          bare
          cause={`No drawing's name has ${model.query.trim()}.`}
          filtered={{ reset: () => model.setQuery('') }}
        />
      ) : (
        <>
          {model.favourites.length > 0 && (
            <Section title="Favorites">
              <CardGrid min="tile">{model.favourites.map(card)}</CardGrid>
            </Section>
          )}
          {model.recent.length > 0 && (
            <Section title="Recently opened">
              <RecentList
                label="Recently opened"
                limit={5}
                className="max-w-regular"
                items={model.recent.map((drawing) => ({
                  id: drawing.id,
                  label: drawing.name,
                  sub: drawing.folder ?? undefined,
                  at: drawing.openedAt,
                  href: hrefFor(drawing.id),
                }))}
              />
            </Section>
          )}
          <Section title="All drawings">
            {model.view === 'grid' ? (
              <CardGrid min="tile">{model.drawings.map(card)}</CardGrid>
            ) : (
              // a new order from the toolbar drops the order a column header chose
              <DrawingTable
                key={model.sort}
                drawings={model.drawings}
                now={model.now}
                onOpen={onOpen}
              />
            )}
          </Section>
        </>
      )}
      {rename}
    </div>
  )
}
