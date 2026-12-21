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
  /** A comment line on each watch stream this often, in ms; absent takes the package's default */
  readonly heartbeatMs: number | undefined
  /** Names the `Host` header may carry besides the loopback ones, lower case */
  readonly allowedHosts: readonly string[]
  /** The OTLP base URL; absent sends no telemetry */
  readonly otlpEndpoint: string | undefined
  readonly otlpHeaders: Readonly<Record<string, string>>
  /** Set in hosted mode only */
  readonly hosted: HostedEnv | undefined
}

export type HostedEnv = {
  readonly databaseUrl: string
  readonly databasePoolMax: number
  /** The public origin, as the browser sees it */
  readonly authUrl: string
  readonly authSecret: string
  /** What the Worker sends as `x-draw-edge`; the server refuses every path but `/health` without it */
  readonly edgeSecret: string
  readonly githubClientId: string
  readonly githubClientSecret: string
  /** The bucket the drawings and previews are in, reached by the server only */
  readonly s3: {
    readonly endpoint: string
    readonly region: string
    readonly bucket: string
    readonly keyId: string
    readonly appKey: string
    /** Before every object key; empty or ending in `/` */
    readonly prefix: string
  }
  readonly signupMode: 'allowlist' | 'open'
  /** GitHub logins admitted in allowlist mode; empty admits nobody */
  readonly signupAllowlist: readonly string[]
  /** Request headers that carry the client's address, set by a proxy in front; empty reads none */
  readonly trustedProxyHeaders: readonly string[]
  /** CIDR ranges of the proxies a forwarded chain passed through */
  readonly trustedProxies: readonly string[]
  /** The legal pages the app links, set per deployment; only the set ones are present */
  readonly legal: { readonly imprintUrl?: string; readonly privacyUrl?: string }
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

/** A comma list, without blanks. */
const list = (value: string) =>
  value
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')

const HOSTED_REQUIRED = [
  'DATABASE_URL',
  'BETTER_AUTH_URL',
  'BETTER_AUTH_SECRET',
  'GITHUB_CLIENT_ID',
  'GITHUB_CLIENT_SECRET',
  'S3_ENDPOINT',
  'S3_REGION',
  'S3_BUCKET',
  'S3_KEY_ID',
  'S3_APP_KEY',
  'EDGE_SECRET',
] as const

/** postgres.js throws with the whole URL, password included, so a bad one is refused here, unquoted. */
const isPostgresUrl = (value: string) =>
  URL.canParse(value) &&
  /^postgres(ql)?:$/.test(new URL(value).protocol) &&
  // It takes the host from after the first `@`, so a raw one would put the password's end in the host name.
  (value.split(/[/?#]/)[2]?.split('@').length ?? 0) <= 2

const isHttpUrl = (value: string) =>
  URL.canParse(value) && /^https?:$/.test(new URL(value).protocol)

const isHttpsUrl = (value: string) => URL.canParse(value) && new URL(value).protocol === 'https:'

/** An origin and nothing else: a path would move Better Auth's routes. */
const isOrigin = (value: string) =>
  isHttpUrl(value) && new URL(value).origin === value.replace(/\/$/, '').toLowerCase()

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
    DRAW_SSE_HEARTBEAT_MS: z.coerce.number().int().min(1).optional(),
    DRAW_ALLOWED_HOSTS: z.string().default(''),
    OTEL_EXPORTER_OTLP_ENDPOINT: z.url({ protocol: /^https?$/ }).optional(),
    OTEL_EXPORTER_OTLP_HEADERS: headers.optional(),
    DATABASE_URL: z.string().optional(),
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).default(5),
    BETTER_AUTH_URL: z.string().optional(),
    BETTER_AUTH_SECRET: z.string().optional(),
    EDGE_SECRET: z.string().optional(),
    GITHUB_CLIENT_ID: z.string().optional(),
    GITHUB_CLIENT_SECRET: z.string().optional(),
    S3_ENDPOINT: z.string().optional(),
    S3_REGION: z.string().optional(),
    S3_BUCKET: z.string().optional(),
    S3_KEY_ID: z.string().optional(),
    S3_APP_KEY: z.string().optional(),
    S3_PREFIX: z.string().optional(),
    SIGNUP_MODE: z.enum(['allowlist', 'open']).default('allowlist'),
    SIGNUP_ALLOWLIST: z.string().default(''),
    TRUSTED_PROXY_HEADERS: z.string().default(''),
    TRUSTED_PROXIES: z.string().default(''),
    IMPRINT_URL: z.string().default(''),
    PRIVACY_URL: z.string().default(''),
  })
  .superRefine((env, context) => {
    const issue = (path: string, message: string) =>
      context.addIssue({ code: 'custom', path: [path], message })
    for (const name of ['IMPRINT_URL', 'PRIVACY_URL'] as const) {
      if (env[name] !== '' && !isHttpsUrl(env[name])) issue(name, 'an https URL')
    }
    if (env.DRAW_MODE === 'hosted') {
      for (const name of HOSTED_REQUIRED) {
        if (env[name] === undefined) issue(name, 'hosted mode needs it')
      }
      if (env.DATABASE_URL !== undefined && !isPostgresUrl(env.DATABASE_URL)) {
        issue('DATABASE_URL', 'a postgres:// URL; percent-encode the password')
      }
      if (env.S3_ENDPOINT !== undefined && !isHttpUrl(env.S3_ENDPOINT)) {
        issue('S3_ENDPOINT', 'an http or https URL')
      }
      // The sweep deletes what its database does not name: only prod may fall on the prod objects by default.
      if (env.APP_ENV !== 'prod' && !env.S3_PREFIX) {
        issue('S3_PREFIX', 'set it outside prod')
      }
      const url = env.BETTER_AUTH_URL
      if (url !== undefined && !isOrigin(url)) {
        issue('BETTER_AUTH_URL', 'an http or https origin, without a path')
      } else if (url !== undefined && env.APP_ENV === 'prod' && !url.startsWith('https:')) {
        issue('BETTER_AUTH_URL', 'https in prod')
      }
      // The shape basalt-server's parseTokens takes: one token, no blanks or commas.
      if (env.EDGE_SECRET !== undefined && !/^[^\s,]{32,}$/.test(env.EDGE_SECRET)) {
        issue('EDGE_SECRET', 'at least 32 characters, no blanks or commas')
      }
      const secret = env.BETTER_AUTH_SECRET
      if (secret !== undefined && secret.length < 32) {
        issue('BETTER_AUTH_SECRET', 'at least 32 characters')
      } else if (env.APP_ENV === 'prod' && secret?.startsWith('dev-only')) {
        issue('BETTER_AUTH_SECRET', 'a dev-only secret is refused in prod')
      }
      return
    }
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
    heartbeatMs: env.DRAW_SSE_HEARTBEAT_MS,
    allowedHosts: list(env.DRAW_ALLOWED_HOSTS.toLowerCase()),
    otlpEndpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
    otlpHeaders: env.OTEL_EXPORTER_OTLP_HEADERS ?? {},
    hosted:
      env.DRAW_MODE === 'hosted'
        ? {
            databaseUrl: env.DATABASE_URL ?? '',
            databasePoolMax: env.DATABASE_POOL_MAX,
            authUrl: new URL(env.BETTER_AUTH_URL ?? '').origin,
            authSecret: env.BETTER_AUTH_SECRET ?? '',
            edgeSecret: env.EDGE_SECRET ?? '',
            githubClientId: env.GITHUB_CLIENT_ID ?? '',
            githubClientSecret: env.GITHUB_CLIENT_SECRET ?? '',
            s3: {
              endpoint: env.S3_ENDPOINT ?? '',
              region: env.S3_REGION ?? '',
              bucket: env.S3_BUCKET ?? '',
              keyId: env.S3_KEY_ID ?? '',
              appKey: env.S3_APP_KEY ?? '',
              prefix: (env.S3_PREFIX || 'draw/prod/').replace(/[^/]$/, '$&/'),
            },
            signupMode: env.SIGNUP_MODE,
            signupAllowlist: list(env.SIGNUP_ALLOWLIST),
            trustedProxyHeaders: list(env.TRUSTED_PROXY_HEADERS),
            trustedProxies: list(env.TRUSTED_PROXIES),
            legal: {
              ...(env.IMPRINT_URL !== '' && { imprintUrl: env.IMPRINT_URL }),
              ...(env.PRIVACY_URL !== '' && { privacyUrl: env.PRIVACY_URL }),
            },
          }
        : undefined,
  }
}
