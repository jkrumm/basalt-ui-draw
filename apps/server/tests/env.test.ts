import { expect, test } from 'bun:test'
import { parseEnv } from '../src/core/env.ts'

const hosted = {
  DRAW_MODE: 'hosted',
  APP_ENV: 'prod',
  HOST: '0.0.0.0',
  DATABASE_URL: 'postgres://draw@127.0.0.1:5432/draw',
  BETTER_AUTH_URL: 'https://draw.example.com',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
  GITHUB_CLIENT_ID: 'id',
  GITHUB_CLIENT_SECRET: 'secret',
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
    /DATABASE_URL.*BETTER_AUTH_URL.*BETTER_AUTH_SECRET.*GITHUB_CLIENT_ID.*GITHUB_CLIENT_SECRET/,
  )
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
  expect(refusal({ BETTER_AUTH_SECRET: `dev-only-${'x'.repeat(32)}` })).toThrow('dev-only')
  expect(
    parseEnv({ ...hosted, APP_ENV: 'dev', BETTER_AUTH_URL: 'http://localhost:3000' }).hosted,
  ).toMatchObject({ authUrl: 'http://localhost:3000' })
})
