/**
 * The process: the only place that reads `process.env`. Boot is env, telemetry, the mode (a folder, or the database
 * and its migrations), listen. The drain is the listener (it waits, bounded, for open requests and watch streams),
 * the schedules (a run under way ends first), the folder or the database, then the telemetry flush.
 * Signals, the deadline and the exit are `basalt-server/lifecycle`'s.
 */
import { createLifecycle, drainListener } from 'basalt-server/lifecycle'
import { createLog } from 'basalt-server/telemetry'
import { createMemoryPreviewStore } from 'basalt-ui-draw/core'
import { MAX_BODY_BYTES } from 'basalt-ui-draw/elysia'
import { parseEnv } from './core/env.ts'
import type { HostedEnv } from './core/env.ts'
import { withoutParameters } from './db/client.ts'
import { createApp, createHostedApp } from './http/app.ts'
import { bootHosted } from './modes/hosted.ts'
import { bootLocal } from './modes/local.ts'
import { startAppTelemetry } from './telemetry.ts'

const log = createLog({ scope: 'basalt-ui-draw' })
const lifecycle = createLifecycle({ version: process.env['GIT_SHA'] })

const env = await lifecycle.boot('env', () => parseEnv(process.env))
const telemetry = await lifecycle.boot('telemetry', () => startAppTelemetry(env))
lifecycle.onDrain('telemetry', () => telemetry.shutdown(), { last: true })

let stopListener: (() => Promise<void>) | undefined
let closeMode: (() => void | Promise<void>) | undefined
let stopSchedules: (() => Promise<void>) | undefined
// In drain order: the listener first, as its requests use the folder or the database.
lifecycle.onDrain('listener', () => stopListener?.())
lifecycle.onDrain('schedules', () => stopSchedules?.())
lifecycle.onDrain(env.mode === 'local' ? 'workspace' : 'database', () => closeMode?.())

let listeningPort: number | null = null
const shared = {
  health: lifecycle.health,
  webDir: env.webDir,
  report: (error: unknown) => log.error('failed', { error: withoutParameters(error) }),
}

async function hostedApp(hosted: HostedEnv) {
  const mode = await bootHosted(hosted, lifecycle, log)
  closeMode = () => mode.close()
  stopSchedules = () => mode.stopSchedules()
  return createHostedApp({ ...shared, ...mode, heartbeatMs: env.heartbeatMs })
}

async function localApp() {
  const mode = await lifecycle.boot('workspace', () => bootLocal(env.drawDir))
  closeMode = () => mode.close()
  return createApp({
    ...shared,
    workspace: mode.workspace,
    previews: createMemoryPreviewStore(),
    allowedHosts: env.allowedHosts,
    port: () => (env.trustNetwork ? null : listeningPort),
    heartbeatMs: env.heartbeatMs,
  })
}

const app = env.hosted ? await hostedApp(env.hosted) : await localApp()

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
