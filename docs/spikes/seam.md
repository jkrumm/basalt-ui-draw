# Spike: seam

The spike code is deleted; e860c14 is the last commit with it. The paths and rerun commands below are history: they run only in a checkout of that commit.

Does an Elysia plugin exported by the package keep its route types and OpenAPI in an app on basalt-server's pinned Elysia?

Proven on a packed tarball (`bun pm pack`), not a workspace link: a link hides the declaration problems a consumer meets. The plugin is built the way the real package is built (`tsup` with `bundle: false`, then `tsc --emitDeclarationOnly --declarationMap`). Code: `spikes/seam/plugin` (three routes standing for the real set) and `spikes/seam/app` (installs the tarball). Outside `make check`: the app's test file is named `openapi.check.ts`, not `*.test.ts`, so the root `bun test` does not find it (its dependencies exist only after a manual install); run it with `bun run test` in `spikes/seam/app`.

| Measure | Result | Consequence |
|-|-|-|
| route types and OpenAPI of the plugin reach the consuming app, typecheck green in both | yes | `basalt-ui-draw/elysia` is the one route source (draw-core-routes) |
| | no | draw-core-routes exports framework-free handlers with schemas; each server writes thin routes |

## Filled

| Id | Measure | Observed | Outcome | Consequence |
|-|-|-|-|-|
| S1 | route types and OpenAPI of the plugin reach the consuming app, typecheck green in both | plugin `tsc --noEmit` rc=0; app `tsc --noEmit` rc=0; app `bun test ./test/openapi.check.ts` 1 pass, 0 fail (5 expects); `find app/node_modules -path '*/elysia/package.json' \| wc -l` prints 1 | yes | `basalt-ui-draw/elysia` is the one route source (draw-core-routes) |

## Setup

- Compiler: typescript 7.0.2 (the repo's pin), `tsup` 9.0.0, bun 1.4.5.
- Pins from basalt-server `packages/server/versions.json`: `elysia` 2.0.0-rc.5, `typebox` 1.4.7, `@elysia/openapi` 2.0.0-rc.1; `@elysia/eden` 2.0.0-rc.1 from `apps/reference/package.json`.
- The plugin keeps `elysia` an exact peer (`2.0.0-rc.5`, also a devDependency); `typebox` is a dependency at 1.4.7.
- The app's only route type is `typeof app`; the plugin also exports `type DrawRoutes = ReturnType<typeof drawRoutes>`. No route type is written by hand.

## Notes for draw-core-routes

- Elysia 2 takes the hook before the handler: `.get(path, hook, handler)`. The Elysia 1 order `.get(path, handler, hook)` leaves the handler's context untyped (TS7031) and puts the hook object in the response type.
- The emitted `dist/index.d.ts` spells the route type out with `import("elysia/types")` and `import("elysia")` references, so no TS2742 arises; the app resolves them to its single Elysia copy.
- The eden client reports the 409 of `PUT /api/drawing` in the error channel (`error.status === 409`, `error.value` is `{ rev: string; conflict: true }`); the 200 body is `data`.
- The type assertions bite: changing an expected type in `src/typecheck.ts` makes `tsc --noEmit` fail (TS2344).

## Reproduce

```sh
cd spikes/seam/plugin && bun install && bun run build && ./node_modules/.bin/tsc --noEmit -p tsconfig.check.json && bun pm pack
cd ../app && bun install && ./node_modules/.bin/tsc --noEmit && bun run test
find node_modules -path '*/elysia/package.json' | wc -l
```
