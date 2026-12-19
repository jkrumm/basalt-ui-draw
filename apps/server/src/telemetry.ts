/** What this server says about itself to the telemetry bootstrap. Without an endpoint nothing is built. */
import { startTelemetry } from 'basalt-server/telemetry'
import type { Telemetry } from 'basalt-server/telemetry'
import type { Env } from './core/env.ts'

export function startAppTelemetry(env: Env): Telemetry {
  return startTelemetry({
    serviceName: 'basalt-ui-draw',
    namespace: 'draw',
    appEnv: env.appEnv,
    gitSha: env.version,
    // No machine label: left unset.
    hostName: '',
    endpoint: env.otlpEndpoint,
    headers: env.otlpHeaders,
  })
}
