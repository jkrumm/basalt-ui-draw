import { openapi } from '@elysia/openapi'
import { Elysia } from 'elysia'
import { drawRoutes } from 'basalt-ui-draw-seam-plugin'

export const app = new Elysia()
  .use(openapi())
  .use(drawRoutes({ workspaceFor: () => ({ name: 'seam' }) }))

export type App = typeof app
