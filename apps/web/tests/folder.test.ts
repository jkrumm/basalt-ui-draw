import { QueryClient } from '@tanstack/react-query'
import { afterEach, expect, test } from 'bun:test'
import { hostedQuery } from '../src/queries/hosted'

const real = globalThis.fetch
afterEach(() => void (globalThis.fetch = real))

const config = async (answer: Response) => {
  globalThis.fetch = (() => Promise.resolve(answer)) as unknown as typeof fetch
  return new QueryClient().query(hostedQuery)
}

test('a folder server says so, and the app without a server does not', async () => {
  expect(await config(Response.json({ hosted: false, folder: true }))).toEqual({
    hosted: false,
    folder: true,
  })
  expect(await config(new Response('no', { status: 404 }))).toEqual({ hosted: false })
})
