import { linkOptions, useNavigate } from '@tanstack/react-router'
import { filter, filters } from 'basalt-ui/controls'
import { Page, PageBar } from 'basalt-ui/page'
import { navTarget } from 'basalt-ui/router'
import { DrawHome } from 'basalt-ui-draw/react'
import type { DrawHomeView } from 'basalt-ui-draw/react'
import { LayoutGrid, Plus, Rows3, Trash2 } from 'lucide-react'
import { useHomeBar } from '../lib/home-bar'
import { AboutLine } from './AboutLine'

const TRASH = navTarget(linkOptions({ to: '/trash' }))

/**
 * The home page of one view: a chosen drawing opens at `/d/<id>`. The drawings page is one page bar (the filter, the
 * sort of the grid, Grid or List, Trash and New drawing as the one primary) over the content; Recent and Favorites
 * have no control to bar.
 */
export function HomePage({ view }: { view: DrawHomeView }) {
  const navigate = useNavigate()
  const open = (id: string): void => void navigate({ to: '/d/$id', params: { id } })
  return (
    <Page>
      {view === 'all' && <HomeBar onOpen={open} />}
      {/* Recent and Favorites have no bar, so an empty vault keeps the button of DrawHome's empty state there */}
      {view === 'all' && <AboutLine />}
      <DrawHome view={view} toolbar={view === 'all' ? 'none' : 'inline'} onOpen={open} />
    </Page>
  )
}

function HomeBar({ onOpen }: { onOpen: (id: string) => void }) {
  const { filter: query, sort, view, controls } = useHomeBar()
  return (
    <PageBar
      search={{ state: query, label: 'Filter by name', placeholder: 'Filter by name' }}
      // the table's column headers sort a list
      {...(controls.view === 'grid' && { controls: filters([filter(sort, 'Sort by')]) })}
      layout={{
        state: view,
        label: 'View',
        options: [
          { value: 'grid', label: 'Grid', icon: LayoutGrid },
          { value: 'list', label: 'List', icon: Rows3 },
        ],
      }}
      actions={[
        { id: 'trash', label: 'Trash', icon: Trash2, href: TRASH },
        {
          id: 'new',
          label: 'New drawing',
          icon: Plus,
          primary: true,
          onClick: () =>
            void controls.create().then((id) => (id === undefined ? undefined : onOpen(id))),
        },
      ]}
    />
  )
}
