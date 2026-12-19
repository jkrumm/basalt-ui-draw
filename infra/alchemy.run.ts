// draw.basalt-ui.com: the web app on a Cloudflare Worker through Alchemy (docs/hosting.md). CI deploys it on a push to
// master that touches the app (.github/workflows/deploy-web.yml); the one stage is `prod`.
// API_ORIGIN (empty means off) and EDGE_SECRET come from the environment of the deploy.
// oxlint-disable import/no-default-export -- Alchemy reads the stack from the default export
import * as Cloudflare from '@alchemy.run/cloudflare'
import * as Alchemy from 'alchemy'
import { adopt } from 'alchemy/AdoptPolicy'
import * as RemovalPolicy from 'alchemy/RemovalPolicy'
import * as Effect from 'effect/Effect'
import * as Redacted from 'effect/Redacted'

export default Alchemy.Stack(
  'draw',
  { providers: Cloudflare.providers(), state: Cloudflare.state() },
  Effect.gen(function* () {
    const stage = yield* Alchemy.Stage
    const prod = stage === 'prod'
    const edgeSecret = process.env['EDGE_SECRET'] ?? ''

    const web = yield* Cloudflare.Website.Vite('Web', {
      name: prod ? 'draw-web' : `draw-web-${stage}`,
      rootDir: 'apps/web',
      main: '../../infra/worker.ts',
      assets: {
        notFoundHandling: 'single-page-application',
        // The Worker runs first for /api/* only; every other path is a static asset.
        runWorkerFirst: ['/api/*'],
      },
      env: {
        API_ORIGIN: process.env['API_ORIGIN'] ?? '',
        // An empty secret is not a valid binding: with no edge secret the Worker sends an empty header.
        ...(edgeSecret === '' ? {} : { EDGE_SECRET: Redacted.make(edgeSecret) }),
      },
      compatibility: { date: '2026-12-01' },
      // The hostname is attached once by hand (docs/hosting.md); workers.dev stays off on prod.
      workersDev: prod ? false : { enabled: true, previewsEnabled: false },
    }).pipe(adopt(prod), RemovalPolicy.retain(prod))

    return { url: web.url }
  }),
)
