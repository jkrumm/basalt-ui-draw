# basalt-ui-draw — Agent Instructions

A file-first drawing workspace around Excalidraw: one published package (`packages/basalt-ui-draw`) of seven areas, plus
apps that use it (`apps/server`, `apps/web`).

## Design system — read DESIGN.md

Read `DESIGN.md` before any UI work: it records this repo's deltas on top of the shipped basalt-ui doctrine, which is
the `basalt-*` rules in `.claude/rules/`. The basalt-ui managed block (stack, precedence, local-bin rule) sits at the
end of this file; `basalt-ui sync` owns it and CI gates it with `sync --check`. Never hand-edit it.

## Validate

Run `make check` (everything) and `make check-fast` (no browser step) bare, never under a `factory slot run` of your own:
each takes its own slots, named `build`, `light` and `browsers`.
`make install` and `make typegen` run bare too, as the install needs no slot: a lead's slot run around any of the four is refused.

`make check` runs `make typegen` (`make install`, then `make browser`: the headless-shell install `playwright-core install --only-shell chromium` and a launch of it, which fails on a missing or partial browser; then `make build`), the generated-file checks and `fmt:check`
(`bun fmt`), then the step `make light`: `lint:basalt` (`bun lint` plus `basalt-ui lint`, `doctor` and `sync --check` from the local bin; after a
`basalt-ui` bump run `./node_modules/.bin/basalt-ui sync`), `typecheck` (`bun check` per workspace, the core alone
with no DOM and no Node types, and the tests and scripts of the package and the root through `tsconfig.tests.json`), `test:light` at `--parallel=2`, the web build and the server's `doctor`; then the step `make browsers`: `test:browsers` at `--parallel=2` (the files that start a Chrome run two at a time, as four at once peaked at 3 GiB, over the 2 GiB step budget). With `factory` installed the two steps run one after the other in their slots; without it, as in CI, side by side. A step host runs `browsers` in `scripts/step.Dockerfile`, whose Playwright tag follows `playwright-core`. CI's `check.yml` runs `make install`, restores the browser cache keyed on playwright-core's version, runs `make browser` and then `make check`, and nothing else.
After a dependency change run `bun scripts/licences.ts` and commit `docs/licences.md` and `NOTICE` (written from
`licences/fonts/`): `make check` fails on a stale one, or on an editor font with no licence text there.
`make typegen` emits the gitignored `dist/` the typecheck of later apps resolves. Spikes are outside `make check`.
`bun run test` runs the suite in parallel (about 130 s); a plain `bun test` is serial, over 4 min.

## Apps and package

Before changing anything under `apps/server/`, Read `apps/server/AGENTS.md`. Before changing anything under `apps/web/`, Read `apps/web/AGENTS.md`. Before changing anything under `packages/basalt-ui-draw/`, Read `packages/basalt-ui-draw/AGENTS.md`; under `packages/basalt-ui-draw/src/react/`, also Read `packages/basalt-ui-draw/src/react/AGENTS.md`. Each holds the gotchas and rules of its area.

## Deploy and verify

Two things are live at https://draw.basalt-ui.com. The web app is a Cloudflare Worker (`infra/`, Alchemy, stack `draw`, stage
`prod` only): a push to master that touches `apps/web`, `packages/basalt-ui-draw`, `infra` or `bun.lock` deploys it through
`.github/workflows/deploy-web.yml`. `infra/worker.ts` runs first only for `/api/*`: it proxies to the server (`API_ORIGIN`)
with `x-draw-edge` set to `EDGE_SECRET`, and answers 404 with `x-draw-api: off` while `API_ORIGIN` is unset. The server
is the container `basalt-ui-draw` on the VPS: a push that touches `apps/server`, `apps/web`, `packages/basalt-ui-draw`,
`bun.lock` or `package.json` deploys it through RollHook (`.github/workflows/deploy-server.yml`, no stored secret,
repository variable `ROLLHOOK_URL`). In hosted mode the server refuses every path but `/health` without `x-draw-edge`
(`src/http/edge-guard.ts`). `make deploy` runs nothing, and nobody deploys by hand. Topology, secrets and rollback:
[docs/hosting.md](docs/hosting.md).

`make version` prints the `version` of `/api/health`, the commit the live server was built from. `make verify`
(`scripts/verify-web.sh`) needs `/`, a deep link and `/commit.txt` to answer, the served web commit to be an ancestor of
`origin/master` with no web deploy path changed since, and `/api/health` to be 200; it also
needs `status` ok, the version to be an ancestor of `origin/master` with no server path changed since, `rollhook verify` to pass and
`/api/me` to answer 401. It runs after the deploys finish, so right after a merge it fails until both workflows are green.

## Release

The npm package ships by `make release PKG=basalt-ui-draw`, never by a merge: [docs/release.md](docs/release.md). Nobody
dispatches `release.yml` or `publish.yml` by hand. A user-visible change of the package adds a changie fragment
(`bunx changie new --projects basalt-ui-draw`). While the major is 0 a breaking commit
bumps the minor.

## Gotchas

- A spike lives in `spikes/<name>/`, outside the workspaces and outside `make check`, with its table in
  `docs/spikes/<name>.md`.
- Ideas and formats come only from excaliself, ExcaliDash, the Obsidian plugin and excalidraw-full. Copy no code.

<!-- basalt:begin 3.68.0 -->

## basalt-ui (managed — do not hand-edit)

Refreshed by `basalt-ui sync`, profile `app`. Edit `DESIGN.md`, not this block.

**Precedence** (highest wins): `DESIGN.md` > the `basalt-*` rules > the `basalt-*` skills > any other advice. Restraint over a bold aesthetic on app screens; on a path under `marketing` in `.basalt/manifest.json` the order is DESIGN.md, then the owner's verdicts, then the `basalt-*` rules.

**Installed:** the `basalt-*` rules in `.claude/rules/` (Claude Code loads each by its paths; any other agent reads the one whose paths match before it edits); skills `/basalt-design`, `/basalt-charts`, `/basalt-app` in `.claude/skills/` (Claude Code); the `basalt-design-reviewer` subagent.

A command's result is a `notify` toast, never a line in the page flow; one that must stay is inline. Action buttons take an icon (`lucide-react`).

**Run the local bin** (`./node_modules/.bin/basalt-ui`; in a workspace the app package's), never `bunx`, `init` included. `.basalt/hook.mjs` lints each edit in Claude Code as it is written and refuses an edit of a managed file. `bun run check` is the gate.

**A defect in basalt-ui:** send it with a minimal reproduction (file, command, output) to the tracker in `bugs.url` of `node_modules/basalt-ui/package.json`. Never patch it locally: no edit under `node_modules`, no local copy of a part, and a waiver only where the `basalt-*ui` rule allows one.

<!-- basalt:end -->
