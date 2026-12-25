/**
 * The entry: builds the router from `routerDefaults` and mounts it. `routerDefaults` sets preloading,
 * the 300/300 pending timing, structural sharing, scroll restoration and the route transition; the
 * pending, error and not-found components are yours (`components/route-*.tsx`), and a router
 * without a pending component never shows pending at all (`doctor` check 12 fails on a missing one).
 * `Register` below is what types `defineNav`, `navTarget` and every `<Link to>`.
 *
 * Scaffold written by `basalt-ui init` to `src/main.tsx`. This file is yours — `basalt-ui sync` will not overwrite it.
 */
import './index.css'
import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createRouter, lazyRouteComponent } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { createQueryClient } from 'basalt-ui/data'
import { BasaltProvider, routerDefaults } from 'basalt-ui/router'
import { LucideProvider } from 'lucide-react'
import { RoutePending } from './components/route-pending'
import { BEFORE_SEND, beforeSend } from './lib/traffic'
import { localWorkspace } from './lib/workspace'
import { seedIfFirstVisit } from './lib/seed'
import './parts'
import { routeTree } from './routeTree.gen'

// The error and not-found screens compose `basalt-ui/page` (about 80 kB gzip), so each is its own
// chunk, fetched at start: a loader that fails offline still has its screen.
const RouteError = lazyRouteComponent(() => import('./components/route-error'), 'RouteError')
const RouteMissing = lazyRouteComponent(() => import('./components/route-missing'), 'RouteMissing')
void RouteError.preload?.()
void RouteMissing.preload?.()

const queryClient = createQueryClient()
const defaults = routerDefaults()

export const router = createRouter({
  routeTree,
  context: { queryClient },
  ...defaults.options,
  Wrap: ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  ),
  defaultPendingComponent: RoutePending,
  defaultErrorComponent: RouteError,
  defaultNotFoundComponent: RouteMissing,
})
// The route transition reads its direction from the nav `AppShell` registers on this router.
defaults.bind(router)

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

// Before the first await: the tracker of a public build runs once this module yields.
Object.assign(window, { [BEFORE_SEND]: beforeSend })

// The first visit starts with three sample drawings; it runs before the first render so the home page lists them.
await seedIfFirstVisit(localWorkspace, () => localStorage)

// `link` makes every link prop (`StatCard href`, `CardAction`, `col.entity`) navigate through the router: no document load.
// Push updates: `live={bindInvalidation(queryClient, channel, o)}` here (docs/bind-invalidation.md).
// The icon defaults the shipped basalt rule names (16 px, 1.5 px stroke): one provider per React root.
createRoot(document.getElementById('root')!).render(
  <BasaltProvider link={defaults.link}>
    <LucideProvider size={16} strokeWidth={1.5} absoluteStrokeWidth>
      <RouterProvider router={router} />
    </LucideProvider>
  </BasaltProvider>,
)
