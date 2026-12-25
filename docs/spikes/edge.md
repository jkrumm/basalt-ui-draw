# Spike: edge

The spike code is deleted; e860c14 is the last commit with it. The paths and rerun commands below are history: they run only in a checkout of that commit.

Does a Cloudflare Worker with static assets and an `/api/*` proxy keep the session cookie same-site, pass the client IP and stream server-sent events? Plan row `draw-spike-edge`; the code is in `spikes/edge/`, outside the workspaces and outside `make check`.

Alchemy version measured: `2.0.0-beta.88` (the `latest` dist-tag, published 2026-12-03, past the 3-day cooldown), with `@alchemy.run/cloudflare` and `@alchemy.run/frontend-frameworks` at the same version.

Effect: alchemy wants ~4.2.0, basalt-server pins 4.2.0

## Table

| Measure | Result | Consequence |
|-|-|-|
| session cookie same-site, client IP reaches the origin, server-sent events pass unbuffered | all three | one origin, draw.basalt-ui.com (draw-host-web, draw-host-server) |
| | any fails | API on its own subdomain with CORS and credentials |
| Alchemy at the repo's pinned version has the Vite website resource | yes | deploy by the cloudflare skill's deploy-alchemy.md |
| | no | the row bumps Alchemy first |

## Filled

| Id | Measure | Observed | Outcome | Consequence |
|-|-|-|-|-|
| E1 | session cookie same-site, client IP reaches the origin, server-sent events pass unbuffered | (a) login 204, then `/api/me` 200 with the cookie's own sid; `sid` on the Worker's own host (host-only), sameSite Lax, httpOnly true, secure true. (b) `x-client-ip` at the origin and `/__ip` equal, a public address. (c) first event after 667 ms and 526 ms in the two passing runs; gaps 1046, 993, 954, 1021, 976, 988, 956, 1052, 954 ms and 1046, 839, 1210, 941, 990, 1011, 996, 959, 1015 ms; 9 of 9 gaps 700 ms or more. | all three | one origin, draw.basalt-ui.com (draw-host-web, draw-host-server) |
| E2 | Alchemy at the repo's pinned version has the Vite website resource | `Cloudflare.Website.Vite` in `@alchemy.run/cloudflare/src/Website/Vite.ts` of beta.88, and `alchemy plan infra/vite-probe.run.ts --stage spike-edge` accepted a stack that declares it (`[Probe] create`) | yes | deploy by the cloudflare skill's deploy-alchemy.md |

## How it was measured

- Origin: `origin.ts` (Bun) with `/api/login`, `/api/me`, `/api/ip` and `/api/events` as the plan row describes, the SSE headers of basalt-server's `sse.ts`.
- Worker: `src/worker.ts`, static assets with SPA fallback and `run_worker_first = ["/api/*", "/__ip"]`; it proxies `/api/*` with the same method, headers and body, adds `x-client-ip` from `cf-connecting-ip`, and returns `new Response(upstream.body, upstream)`.
- Deploy: a temporary workflow, `bun run alchemy deploy infra/alchemy.run.ts --stage spike-edge --force`, destroyed afterwards (the Worker answers 404, the workflow is deleted).
- E1: `measure.ts` drives Chrome through playwright-core against the deployed Worker. "Unbuffered" is the plan row's rule (first event within 3 s, at least 8 of the 9 gaps between the 10 events 700 ms or more).
- E2 needs a stack file: `infra/vite-probe.run.ts` is only planned, never deployed.

## Findings the later rows need

- **A quick tunnel cannot carry the stream.** The first E1 run used a Cloudflare quick tunnel as the origin, as the plan row's default says. All ten events arrived together after 9051 ms, and so they did when read straight from the quick tunnel without the Worker. Cloudflare documents that Quick Tunnels do not support server-sent events. The origin itself streams (1 s gaps on localhost), so that run measured the tunnel, not the Worker, and its result is void. The passing runs use an SSH reverse tunnel (localhost.run) as the origin, which streams. draw-host-server must be verified behind a named tunnel, never a quick one.
- **Through a Cloudflare origin, `cf-connecting-ip` at the origin is not the client.** Behind the quick tunnel it differed from the Worker's `cf-connecting-ip`; behind a plain origin it was equal. The Worker's `x-client-ip` was equal in every run. The server reads `x-client-ip` for the client address.
- **One transient.** The first run against the SSH tunnel answered the login with 520 (and so failed (a)); the same request by curl and two later browser runs answered 204. Not reproduced; a 520 is the origin side, and the tunnel was a free anonymous one.
- **Chrome.** Headless Google Chrome of the mini, playwright-core 1.66.0 (newest past the cooldown).
