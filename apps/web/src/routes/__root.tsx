/**
 * The root route: the shell around every page. `NAV` draws the rail, the phone's bar and the breadcrumb; the
 * search box and the drawing tree sit in the rail, and the shell's search row opens the command palette, which
 * searches the drawings too. `DrawProvider` is the one seam of the draw parts: the browser's IndexedDB workspace
 * and nothing that calls a server.
 */
import type { QueryClient } from '@tanstack/react-query'
import { Outlet, createRootRouteWithContext, useNavigate, useParams } from '@tanstack/react-router'
import { AppShell, CommandPalette, defineCommands } from 'basalt-ui/shell'
import {
  DrawProvider,
  defaultHrefFor,
  drawPaletteSource,
  drawTabCommands,
} from 'basalt-ui-draw/react'
import { useState } from 'react'
import { workspace } from '../lib/workspace'
import { NAV } from '../nav'
import { railBlocks } from '../rail'

export type RouterContext = { queryClient: QueryClient }

const SOURCES = [drawPaletteSource({ workspace, hrefFor: defaultHrefFor })]

function RootLayout() {
  const { id } = useParams({ strict: false })
  const navigate = useNavigate()
  const [paletteOpen, setPaletteOpen] = useState(false)
  const open = (next: string): void => void navigate({ to: '/d/$id', params: { id: next } })
  const [commands] = useState(() => defineCommands(drawTabCommands({ onActiveChange: open })))
  return (
    <DrawProvider workspace={workspace} toasts>
      <AppShell
        nav={NAV}
        brand={{ name: 'Draw' }}
        blocks={railBlocks({ active: id, onOpen: open })}
        search={{ onOpen: () => setPaletteOpen(true) }}
      >
        <Outlet />
        <CommandPalette
          commands={commands}
          open={paletteOpen}
          onOpenChange={setPaletteOpen}
          sources={SOURCES}
        />
      </AppShell>
    </DrawProvider>
  )
}

export const Route = createRootRouteWithContext<RouterContext>()({ component: RootLayout })
