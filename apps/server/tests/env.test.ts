import { expect, test } from 'bun:test'
import { parseEnv } from '../src/core/env.ts'

const hosted = {
  DRAW_MODE: 'hosted',
  APP_ENV: 'prod',
  HOST: '0.0.0.0',
  DATABASE_URL: 'postgres://draw@127.0.0.1:5432/draw',
  BETTER_AUTH_URL: 'https://draw.example.com',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
  EDGE_SECRET: 'e'.repeat(32),
  GITHUB_CLIENT_ID: 'id',
  GITHUB_CLIENT_SECRET: 'secret',
  S3_ENDPOINT: 'https://s3.example.com',
  S3_REGION: 'region',
  S3_BUCKET: 'bucket',
  S3_KEY_ID: 'key-id',
  S3_APP_KEY: 'app-key',
}

test('hosted mode admits nobody and trusts no header by default', () => {
  const env = parseEnv(hosted).hosted
  expect(env).toMatchObject({
    signupMode: 'allowlist',
    signupAllowlist: [],
    trustedProxyHeaders: [],
    trustedProxies: [],
    databasePoolMax: 5,
  })
})

test('hosted mode names every missing variable', () => {
  expect(() => parseEnv({ DRAW_MODE: 'hosted' })).toThrow(
    /DATABASE_URL.*BETTER_AUTH_URL.*BETTER_AUTH_SECRET.*GITHUB_CLIENT_ID.*GITHUB_CLIENT_SECRET.*S3_ENDPOINT.*S3_REGION.*S3_BUCKET.*S3_KEY_ID.*S3_APP_KEY.*EDGE_SECRET/,
  )
})

test('the object prefix is draw/prod/ by default in prod only, and always ends in a slash', () => {
  const dev = { ...hosted, APP_ENV: 'dev', BETTER_AUTH_URL: 'http://localhost:3000' }
  expect(() => parseEnv(dev)).toThrow('S3_PREFIX: set it outside prod')
  expect(() => parseEnv({ ...dev, S3_PREFIX: '' })).toThrow('S3_PREFIX: set it outside prod')
  expect(parseEnv(hosted).hosted?.s3.prefix).toBe('draw/prod/')
  expect(parseEnv({ ...hosted, S3_PREFIX: 'draw/test' }).hosted?.s3.prefix).toBe('draw/test/')
  expect(() => parseEnv({ ...hosted, S3_ENDPOINT: 's3.example.com' })).toThrow('S3_ENDPOINT')
})

test('a DATABASE_URL that does not parse is refused without being quoted', () => {
  const refusal = () => parseEnv({ ...hosted, DATABASE_URL: 'postgres://draw:pa/ss@db:5432/draw' })
  expect(refusal).toThrow('DATABASE_URL: a postgres:// URL')
  expect(refusal).not.toThrow('pa/ss')
  expect(() => parseEnv({ ...hosted, DATABASE_URL: 'postgres://draw:p@ss@db/draw' })).toThrow(
    'percent-encode',
  )
})

test('prod refuses a public address that is not https, a path on it, and a weak secret', () => {
  const refusal = (changed: Record<string, string>) => () => parseEnv({ ...hosted, ...changed })
  expect(refusal({ BETTER_AUTH_URL: 'http://draw.example.com' })).toThrow('https in prod')
  expect(refusal({ BETTER_AUTH_URL: 'https://draw.example.com/app' })).toThrow('without a path')
  expect(refusal({ BETTER_AUTH_SECRET: 'short' })).toThrow('at least 32')
  expect(refusal({ EDGE_SECRET: 'short' })).toThrow('EDGE_SECRET')
  expect(refusal({ EDGE_SECRET: `${'e'.repeat(20)} ${'e'.repeat(20)}` })).toThrow('EDGE_SECRET')
  expect(refusal({ BETTER_AUTH_SECRET: `dev-only-${'x'.repeat(32)}` })).toThrow('dev-only')
  expect(
    parseEnv({
      ...hosted,
      APP_ENV: 'dev',
      BETTER_AUTH_URL: 'http://localhost:3000',
      S3_PREFIX: 'draw/dev/',
    }).hosted,
  ).toMatchObject({ authUrl: 'http://localhost:3000' })
})
