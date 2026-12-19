/**
 * The root route: the shell around every page. `NAV` draws the rail, the phone's bar and the breadcrumb;
 * the drawing tree sits in the rail. `DrawProvider` is the one seam of the draw parts: the browser's
 * IndexedDB workspace and nothing that calls a server.
 */
import type { QueryClient } from '@tanstack/react-query'
import { Outlet, createRootRouteWithContext, useParams } from '@tanstack/react-router'
import { AppShell } from 'basalt-ui/shell'
import { DrawProvider, DrawTree } from 'basalt-ui-draw/react'
import { workspace } from '../lib/workspace'
import { NAV } from '../nav'

export type RouterContext = { queryClient: QueryClient }

function DrawingsPanel() {
  const { id } = useParams({ strict: false })
  return <DrawTree active={id} />
}

function RootLayout() {
  return (
    <DrawProvider workspace={workspace} toasts>
      <AppShell
        nav={NAV}
        brand={{ name: 'Draw' }}
        blocks={[{ kind: 'custom', id: 'drawings', render: () => <DrawingsPanel /> }]}
      >
        <Outlet />
      </AppShell>
    </DrawProvider>
  )
}

export const Route = createRootRouteWithContext<RouterContext>()({ component: RootLayout })
