// E2: does this Alchemy version have the Vite website resource? `alchemy plan` must accept this stack.
// It is only planned, never deployed.
import * as Cloudflare from '@alchemy.run/cloudflare'
import * as Alchemy from 'alchemy'
import * as Effect from 'effect/Effect'

export default Alchemy.Stack(
  'basalt-ui-draw-spike-edge-vite',
  { providers: Cloudflare.providers(), state: Cloudflare.state() },
  Effect.gen(function* () {
    const site = yield* Cloudflare.Website.Vite('Probe', {
      name: 'draw-spike-edge-vite',
      rootDir: 'vite-probe',
      assets: { notFoundHandling: 'single-page-application', runWorkerFirst: ['/api/*'] },
    })

    return { url: site.url }
  }),
)
