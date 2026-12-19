/**
 * The process: the only place that reads `process.env`. Boot is env, telemetry, workspace, listen. The drain is the
 * listener (it waits, bounded, for open requests and watch streams), the workspace, then the telemetry flush.
 * Signals, the deadline and the exit are `basalt-server/lifecycle`'s.
 */
import { createLifecycle, drainListener } from 'basalt-server/lifecycle'
import { createLog } from 'basalt-server/telemetry'
import { createMemoryPreviewStore } from 'basalt-ui-draw/core'
import { MAX_BODY_BYTES } from 'basalt-ui-draw/elysia'
import { parseEnv } from './core/env.ts'
import { createApp } from './http/app.ts'
import { bootHosted } from './modes/hosted.ts'
import { bootLocal } from './modes/local.ts'
import { startAppTelemetry } from './telemetry.ts'

const log = createLog({ scope: 'basalt-ui-draw' })
const lifecycle = createLifecycle({ version: process.env['GIT_SHA'] })

const env = await lifecycle.boot('env', () => parseEnv(process.env))
const telemetry = await lifecycle.boot('telemetry', () => startAppTelemetry(env))
lifecycle.onDrain('telemetry', () => telemetry.shutdown(), { last: true })

let stopListener: (() => Promise<void>) | undefined
let closeMode: (() => void) | undefined
// In drain order: the listener first, as its requests use the workspace.
lifecycle.onDrain('listener', () => stopListener?.())
lifecycle.onDrain('workspace', () => closeMode?.())

const mode = await lifecycle.boot('workspace', () =>
  env.mode === 'local' ? bootLocal(env.drawDir) : bootHosted(),
)
closeMode = () => mode.close()

let listeningPort: number | null = null
const app = createApp({
  health: lifecycle.health,
  workspace: mode.workspace,
  previews: createMemoryPreviewStore(),
  webDir: env.webDir,
  allowedHosts: env.allowedHosts,
  port: () => (env.trustNetwork ? null : listeningPort),
  report: (error) => log.error('failed', { error }),
})

const server = await lifecycle.boot('listen', () => {
  const listening = app.listen({
    port: env.port,
    hostname: env.host,
    // Above the largest drawing, so the route's own 413 answers.
    maxRequestBodySize: MAX_BODY_BYTES * 2,
  }).server
  if (!listening) throw new Error('no server')
  listeningPort = listening.port ?? null
  stopListener = () => drainListener(listening)
  return listening
})

log.info(`listening on ${server.url.origin} (${env.appEnv}, ${env.version})`)
