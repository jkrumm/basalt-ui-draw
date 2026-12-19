/** The process's configuration, parsed once at boot from the environment object `main.ts` passes in. */
import { parseEnv as parseVariables } from 'basalt-server/env'
import { parseOtlpHeaders } from 'basalt-server/telemetry'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'

export type Env = {
  readonly port: number
  readonly host: string
  readonly appEnv: 'prod' | 'dev'
  /** `GIT_SHA`, what `/health` reports as the version */
  readonly version: string
  readonly mode: 'local' | 'hosted'
  /** The folder of drawings; set in local mode */
  readonly drawDir: string
  /** The web build served outside `/api` */
  readonly webDir: string
  /** A container publishes the port on loopback only, so a non-loopback bind is safe */
  readonly trustNetwork: boolean
  /** Names the `Host` header may carry besides the loopback ones, lower case */
  readonly allowedHosts: readonly string[]
  /** The OTLP base URL; absent sends no telemetry */
  readonly otlpEndpoint: string | undefined
  readonly otlpHeaders: Readonly<Record<string, string>>
}

const LOOPBACK_BINDS = ['127.0.0.1', '::1', 'localhost']
const DEFAULT_WEB_DIR = fileURLToPath(new URL('../../../web/dist', import.meta.url))

const headers = z.string().transform((value, context) => {
  try {
    return parseOtlpHeaders(value)
  } catch (error) {
    context.addIssue({ code: 'custom', message: error instanceof Error ? error.message : '' })
    return z.NEVER
  }
})

const schema = z
  .object({
    PORT: z.coerce.number().int().min(0).max(65_535).default(3000),
    HOST: z.string().default('127.0.0.1'),
    APP_ENV: z.enum(['dev', 'prod']).default('dev'),
    GIT_SHA: z.string().default('unknown'),
    DRAW_MODE: z.enum(['local', 'hosted']).default('local'),
    DRAW_DIR: z.string().optional(),
    WEB_DIR: z.string().default(DEFAULT_WEB_DIR),
    DRAW_TRUST_NETWORK: z.literal('1').optional(),
    DRAW_ALLOWED_HOSTS: z.string().default(''),
    OTEL_EXPORTER_OTLP_ENDPOINT: z.url({ protocol: /^https?$/ }).optional(),
    OTEL_EXPORTER_OTLP_HEADERS: headers.optional(),
  })
  .superRefine((env, context) => {
    if (env.DRAW_MODE !== 'local') return
    if (env.DRAW_DIR === undefined) {
      context.addIssue({ code: 'custom', message: 'local mode needs DRAW_DIR' })
    }
    if (!LOOPBACK_BINDS.includes(env.HOST) && env.DRAW_TRUST_NETWORK !== '1') {
      context.addIssue({
        code: 'custom',
        message:
          'local mode serves without sign-in: bind 127.0.0.1, or set DRAW_TRUST_NETWORK=1 when a container publishes the port on loopback only',
      })
    }
  })

/** Throws one line that names every wrong variable and never quotes a value. */
export function parseEnv(source: Readonly<Record<string, string | undefined>>): Env {
  const env = parseVariables(schema, source)
  return {
    port: env.PORT,
    host: env.HOST,
    appEnv: env.APP_ENV,
    version: env.GIT_SHA,
    mode: env.DRAW_MODE,
    drawDir: env.DRAW_DIR ?? '',
    webDir: env.WEB_DIR,
    trustNetwork: env.DRAW_TRUST_NETWORK === '1',
    allowedHosts: env.DRAW_ALLOWED_HOSTS.split(',')
      .map((name) => name.trim().toLowerCase())
      .filter((name) => name !== ''),
    otlpEndpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
    otlpHeaders: env.OTEL_EXPORTER_OTLP_HEADERS ?? {},
  }
}
