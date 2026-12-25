# apps/server — Agent Instructions

Read this before changing anything under `apps/server/`. The root `AGENTS.md` holds `make check`, deploy and release.

A basalt-server app that serves the package's routes and the web build (`WEB_DIR`, default `apps/web/dist`; without one
it answers the API alone). Local mode (the default) is a folder, `DRAW_DIR`, with **no sign-in**: `src/http/guard.ts`
refuses a `Host` that is not a loopback name or in `DRAW_ALLOWED_HOSTS`, and a write from another `Origin`; a bind
beyond loopback needs `DRAW_TRUST_NETWORK=1`, which the image sets (publish its port on `127.0.0.1` only) and which also
drops the port half of the `Host` check. The image has no git, so it treats every folder as a plain one: snapshots and
the trash go to `<folder>/.draw`. `src/core/env.ts` lists every variable; `src/main.ts` alone reads
`process.env`. No Effect code (the Workspace seam is promise-based), so it declares no `effect`.

**Hosted mode** (`DRAW_MODE=hosted`) is Better Auth over Postgres, schema `basalt_ui_draw`: GitHub sign-in only, no
password and no mail. `src/auth/guard.ts` (basalt-server's `bearer`, its async `authenticate`, `guardedPrefixes: ['/api']` and `publicPrefixes: ['/api/auth', '/api/s']`) requires a
session or an access token on every `/api` path except `/api/auth/*`, `/api/config`, `/api/health`,
`/api/openapi.json` and `/api/s/*`, which are public before `authenticate` runs; the 403 rules run in a hook after it. `src/store` keeps an account's drawings: a row per drawing and per revision
in Postgres, and each revision's scene as an immutable object in an S3-compatible bucket, under `S3_PREFIX`.

- A save is decided by one compare-and-set on the row's rev. The object goes in first, under a fresh key, and is
  deleted again only when the transaction is known not to have committed; everything else left over is the sweep's
  (03:10 UTC, objects older than a day that no revision names).
- Both sweeps throw and delete nothing when their table has no row at all while the bucket has day-old objects.
- `ObjectStore` holds the prefix, and `createFakeObjectStore` is its test double. Nothing hands out a bucket address.
- A preview is stored under the rev or the scene hash it was put with, and is removed when no kept revision has it. Its
  format is named in the object key (`previewSuffix`), so a scene keeps one object among every type and format.
- Quotas are in `src/store/quota.ts`, checked under a per-account advisory lock; a breach is `WorkspaceError('quota')`.
  Folder rows (`mkdir`, the parent of a move) are capped at `MAX_FOLDERS`; a preview put is refused (`not-found`) unless
  a revision of that drawing has the rev or scene hash, so the kept history bounds previews.
- `watch` is per process: a second instance during a rollout does not see the first's writes.

- The guard refuses an access token (`src/tokens`) on `/api/account/*`: a route only a signed-in person may call goes
  under it (`SESSION_PATHS`). On `/api/auth/*` a token is refused in the hook after `bearer` (the path is public, so no user stands behind it); on `/api/s/*` it is ignored. `/api/share` and `/api/shares*` take a session or a write token
  (`PUBLISH_PATHS`); a read token is refused there, even to list.
- Publishing (`src/share`, [docs/share.md](docs/share.md)): a snapshot is its own object under
  `shares/`, never `drawings/`. Its sweep (03:20 UTC) keeps only what a live link names. A malformed, unknown and
  revoked id are one 404, so nothing may answer them apart.
- `githubLogin` decides who may come in, and Better Auth keeps a mapped profile value only for a writable field: its
  client routes are closed in `disabledPaths` instead. A new route that writes a user belongs there.
- Better Auth's routes are registered as `GET` and `POST`: an `.all` route loses a `GET` to the web build's `/*`.
- An account is deleted only after every purger of `src/account/purge.ts` ran, and never while none is registered: a
  store of user data registers one at boot.
- Without `TRUSTED_PROXY_HEADERS` every client shares one rate-limit bucket per path.
- `EDGE_SECRET` (32+ characters) is required in hosted mode: `src/http/edge-guard.ts` runs before the session guard and
  answers 403 `edge_required` to every path but `/health` unless `x-draw-edge` matches. `createHostedApp` skips it only
  without `edgeSecret`, which `bootHosted` always sets.
- After a change of `src/db/*-schema.ts` run `bunx drizzle-kit generate` in `apps/server`; after a rebase over another
  migration delete yours and generate again. The first migration says `CREATE SCHEMA IF NOT EXISTS`, edited by hand.

- `openapi.json` (hosted mode's routes, which hold local mode's) is committed and a test fails on drift: `bun run --cwd apps/server spec` rewrites it.
- A route with a `response` map takes its whole answer list from it: `@elysia/openapi` drops `detail.responses`. A
  200 that is no JSON is a titled `t.Unknown` with `$schema` (without it the generator drops the answer) that
  `src/http/openapi.ts` maps to its content type. `drawRoutes` documents those two answers in `detail.responses`
  instead, with no `response` map; this server passes `mediaTypes: false`, because `checkContract` reads `response`.
- `make image` is not part of `make check`; its install omits peers and hoists, so a new
  runtime dependency of the package goes in `dependencies`.
