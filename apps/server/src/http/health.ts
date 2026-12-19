/** The lifecycle's report as typed routes, public at the root for a probe and under `/api` for a caller. */
import { Problem } from 'basalt-server/elysia'
import type { Health } from 'basalt-server/lifecycle'
import { Elysia, t } from 'elysia'

const report = { version: t.String(), reasons: t.Array(t.String()) }
const serving = t.Object({ status: t.Union([t.Literal('ok'), t.Literal('degraded')]), ...report })
const draining = t.Object({ status: t.Literal('draining'), ...report })

const schema = { response: { 200: serving, 500: Problem, 503: draining } }

export const HEALTH_PATHS = ['/health', '/api/health'] as const

export function healthRoutes(health: Health) {
  const answer = () => {
    const { status, version, reasons } = health.report()
    return { status, version, reasons: [...reasons] }
  }
  return new Elysia()
    .get('/health', schema, ({ status }) => {
      const { status: state, ...body } = answer()
      return state === 'draining'
        ? status(503, { status: state, ...body })
        : status(200, { status: state, ...body })
    })
    .get('/api/health', schema, ({ status }) => {
      const { status: state, ...body } = answer()
      return state === 'draining'
        ? status(503, { status: state, ...body })
        : status(200, { status: state, ...body })
    })
}
