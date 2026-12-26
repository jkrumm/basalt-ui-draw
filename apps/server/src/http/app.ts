/**
 * The Elysia root: the span, the error answer, the guard, the routes. Everything arrives as an argument. Local and
 * hosted mode differ in the guard, in whose drawings a request sees, and in the account routes.
 */
import { healthRoutes, problemFromError, requestSpan } from 'basalt-server/elysia'
import type { Health } from 'basalt-server/lifecycle'
import type { PreviewStore, Workspace } from 'basalt-ui-draw/core'
import { drawRoutes } from 'basalt-ui-draw/elysia'
import type { DrawRoutesOptions } from 'basalt-ui-draw/elysia'
import { Elysia, t } from 'elysia'
import { accountRoutes } from '../account/index.ts'
import { sessionGuard } from '../auth/guard.ts'
import type { SessionGuardOptions } from '../auth/guard.ts'
import { authRoutes } from '../auth/index.ts'
import type { LegalUrls } from '../auth/index.ts'
import type { SignupMode } from '../auth/service.ts'
import { shareRoutes } from '../share/index.ts'
import type { ShareRoutesOptions } from '../share/index.ts'
import { tokenRoutes } from '../tokens/index.ts'
import type { TokenService } from '../tokens/service.ts'
import { edgeGuard } from './edge-guard.ts'
import { localGuard } from './guard.ts'
import type { GuardOptions } from './guard.ts'
import { openApiRoutes } from './openapi.ts'
import { webRoutes } from './web.ts'

type CommonDeps = {
  readonly health: Health
  readonly webDir: string
  /** where an unexpected error is told; the answer says nothing about it */
  readonly report: (error: unknown) => void
}

export type AppDeps = CommonDeps &
  GuardOptions & {
    readonly workspace: Workspace
    readonly previews: PreviewStore
    readonly heartbeatMs?: number | undefined
  }

export type HostedAppDeps = CommonDeps &
  SessionGuardOptions &
  Pick<DrawRoutesOptions, 'workspaceFor' | 'previewsFor'> &
  Pick<ShareRoutesOptions, 'shares' | 'log'> & {
    readonly signup: SignupMode
    /** A watch stream's comment-line interval; absent takes the package's default */
    readonly heartbeatMs?: number | undefined
    /** `EDGE_SECRET`: with it every path but `/health` needs `x-draw-edge`. Unset only where a test has no Worker. */
    readonly edgeSecret?: string
    readonly tokens: TokenService
    readonly usageOf: Parameters<typeof accountRoutes>[0]
    /** The legal pages `/api/config` names; none without it */
    readonly legal?: LegalUrls
  }

const HEALTH_PATHS = ['/health', '/api/health']

/** The package's health route, at the root for a probe and under `/api` for a caller. */
const bothHealthRoutes = (health: Health) =>
  new Elysia().use(healthRoutes(health)).group('/api', (api) => api.use(healthRoutes(health)))

// First: the span wraps the whole request. Health is probed every few seconds and traced never.
const root = (report: CommonDeps['report']) =>
  new Elysia()
    .use(requestSpan({ ignorePaths: HEALTH_PATHS }))
    .onError(({ error }) => problemFromError(error, report))

const FolderConfig = t.Object({ hosted: t.Literal(false), folder: t.Literal(true) })

/** Tells the web app that the drawings are this server's folder, not the browser's. */
const folderConfig = () =>
  new Elysia().get(
    '/api/config',
    { detail: { summary: 'That this server serves one folder' }, response: { 200: FolderConfig } },
    () => ({ hosted: false as const, folder: true as const }),
  )

export function createApp(deps: AppDeps) {
  const app = root(deps.report)
    .use(localGuard(deps))
    .use(bothHealthRoutes(deps.health))
    .use(folderConfig())
    .use(
      drawRoutes({
        workspaceFor: () => deps.workspace,
        previewsFor: () => deps.previews,
        mediaTypes: false,
        ...(deps.heartbeatMs !== undefined && { heartbeatMs: deps.heartbeatMs }),
      }),
    )
  return app.use(openApiRoutes(() => app)).use(webRoutes(deps.webDir))
}

export function createHostedApp(deps: HostedAppDeps) {
  const { workspaceFor, previewsFor } = deps
  const app = root(deps.report)
    .use(deps.edgeSecret === undefined ? new Elysia() : edgeGuard(deps.edgeSecret))
    .use(sessionGuard(deps))
    .use(bothHealthRoutes(deps.health))
    .use(authRoutes(deps))
    .use(tokenRoutes(deps.tokens))
    .use(accountRoutes(deps.usageOf))
    .use(shareRoutes({ ...deps, workspaceFor }))
    .use(
      drawRoutes({
        workspaceFor,
        mediaTypes: false,
        ...(previewsFor && { previewsFor }),
        ...(deps.heartbeatMs !== undefined && { heartbeatMs: deps.heartbeatMs }),
      }),
    )
  return app.use(openApiRoutes(() => app)).use(webRoutes(deps.webDir))
}

/** What a same-repo TypeScript caller builds its Eden client from: hosted mode's routes hold local mode's. */
export type App = ReturnType<typeof createHostedApp>
