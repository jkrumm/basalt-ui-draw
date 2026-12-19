/** The Elysia root: the span, the error answer, the guard, the routes. Everything arrives as an argument. */
import { problemFromError, requestSpan } from 'basalt-server/elysia'
import type { Health } from 'basalt-server/lifecycle'
import type { PreviewStore, Workspace } from 'basalt-ui-draw/core'
import { drawRoutes } from 'basalt-ui-draw/elysia'
import { Elysia } from 'elysia'
import { localGuard } from './guard.ts'
import type { GuardOptions } from './guard.ts'
import { HEALTH_PATHS, healthRoutes } from './health.ts'
import { openApiRoutes } from './openapi.ts'
import { webRoutes } from './web.ts'

export type AppDeps = GuardOptions & {
  readonly health: Health
  readonly workspace: Workspace
  readonly previews: PreviewStore
  readonly webDir: string
  /** where an unexpected error is told; the answer says nothing about it */
  readonly report: (error: unknown) => void
}

export function createApp(deps: AppDeps) {
  const app = new Elysia()
    // First: the span wraps the whole request. Health is probed every few seconds and traced never.
    .use(requestSpan({ ignorePaths: HEALTH_PATHS }))
    .onError(({ error }) => problemFromError(error, deps.report))
    .use(localGuard(deps))
    .use(healthRoutes(deps.health))
    .use(drawRoutes({ workspaceFor: () => deps.workspace, previewsFor: () => deps.previews }))
  return app.use(openApiRoutes(() => app)).use(webRoutes(deps.webDir))
}

/** What a same-repo TypeScript caller builds its Eden client from. */
export type App = ReturnType<typeof createApp>
