import { expect, test } from 'bun:test'
import { chromiumOf } from '../../src/node/render.ts'

test('a browser whose connection fails is killed', async () => {
  let killed = 0
  const chromium = {
    launchServer: async () => ({
      wsEndpoint: () => 'ws://127.0.0.1:0',
      kill: async () => {
        killed += 1
      },
    }),
    connect: async () => {
      throw new Error('no connection')
    },
  } as unknown as Parameters<typeof chromiumOf>[0]

  await expect(chromiumOf(chromium, {})).rejects.toThrow('no connection')
  expect(killed).toBe(1)
})
