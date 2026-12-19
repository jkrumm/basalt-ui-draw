// The edge spike's stack: a Worker with static assets (SPA fallback) that runs first for /api/* and /__ip.
// Run from spikes/edge: `bun run alchemy deploy infra/alchemy.run.ts --stage spike-edge --force`.
// SPIKE_ORIGIN is the address of the origin the Worker proxies /api/* to; the workflow passes it in.
import * as Cloudflare from '@alchemy.run/cloudflare'
import * as Alchemy from 'alchemy'
import * as Effect from 'effect/Effect'

export default Alchemy.Stack(
  'basalt-ui-draw-spike-edge',
  { providers: Cloudflare.providers(), state: Cloudflare.state() },
  Effect.gen(function* () {
    const site = yield* Cloudflare.Worker('Site', {
      name: 'draw-spike-edge',
      main: './src/worker.ts',
      assets: {
        directory: './public',
        notFoundHandling: 'single-page-application',
        runWorkerFirst: ['/api/*', '/__ip'],
      },
      env: { ORIGIN: process.env.SPIKE_ORIGIN ?? 'https://origin.invalid' },
      compatibility: { date: '2026-12-01' },
      workersDev: true,
    })

    return { url: site.url }
  }),
)
