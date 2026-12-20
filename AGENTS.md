# basalt-ui-draw — Agent Instructions

A file-first drawing workspace around Excalidraw: one published package (`packages/basalt-ui-draw`) of seven areas, plus
apps that use it (`apps/server`, `apps/web`).

## Design system — read DESIGN.md

Read `DESIGN.md` before any UI work: it records this repo's deltas on top of the shipped basalt-ui doctrine, which is
the `basalt-*` rules in `.claude/rules/`. The basalt-ui managed block (stack, precedence, local-bin rule) sits at the
end of this file; `basalt-ui sync` owns it and CI gates it with `sync --check`. Never hand-edit it.

## Validate

`make check` runs `make typegen` (`bun install --frozen-lockfile`, `bun run build`), then `bun run pre`: `fmt:check`
(`bun fmt`), `lint:basalt` (`bun lint` plus `basalt-ui lint`, `doctor` and `sync --check` from the local bin; after a
`basalt-ui` bump run `./node_modules/.bin/basalt-ui sync`), `typecheck` (`bun check` per workspace, and the core alone
with no DOM and no Node types) and `test` (`bun test --parallel=4`), then the server's `doctor`. CI's `check.yml` runs `make check` and nothing else.
After a dependency change run `bun scripts/licences.ts` and commit `docs/licences.md` and `NOTICE` (written from
`licences/fonts/`): `make check` fails on a stale one, or on an editor font with no licence text there.
`make typegen` emits the gitignored `dist/` the typecheck of later apps resolves. Spikes are outside `make check`.
`bun run test` runs the suite in parallel (about 70 s); a plain `bun test` is serial, over 4 min.

## Server (`apps/server`)

A basalt-server app that serves the package's routes and the web build (`WEB_DIR`, default `apps/web/dist`; without one
it answers the API alone). Local mode (the default) is a folder, `DRAW_DIR`, with **no sign-in**: `src/http/guard.ts`
refuses a `Host` that is not a loopback name or in `DRAW_ALLOWED_HOSTS`, and a write from another `Origin`; a bind
beyond loopback needs `DRAW_TRUST_NETWORK=1`, which the image sets (publish its port on `127.0.0.1` only) and which also
drops the port half of the `Host` check. The image has no git, so it treats every folder as a plain one: snapshots and
the trash go to `<folder>/.draw`. `src/core/env.ts` lists every variable; `src/main.ts` alone reads
`process.env`. No Effect code (the Workspace seam is promise-based), so it declares no `effect`.

**Hosted mode** (`DRAW_MODE=hosted`) is Better Auth over Postgres, schema `basalt_ui_draw`: GitHub sign-in only, no
password and no mail. `src/auth/guard.ts` requires a session or an access token on every `/api` path except `/api/auth/*`,
`/api/config`, `/api/health`, `/api/openapi.json` and `/api/s/*`. `src/store` keeps an account's drawings: a row per drawing and per revision
in Postgres, and each revision's scene as an immutable object in an S3-compatible bucket, under `S3_PREFIX`.

- A save is decided by one compare-and-set on the row's rev. The object goes in first, under a fresh key, and is
  deleted again only when the transaction is known not to have committed; everything else left over is the sweep's
  (03:10 UTC, objects older than a day that no revision names).
- `ObjectStore` holds the prefix, and `createFakeObjectStore` is its test double. Nothing hands out a bucket address.
- A preview is stored under the rev or the scene hash it was put with, and is removed when no kept revision has it.
- Quotas are in `src/store/quota.ts`, checked under a per-account advisory lock; a breach is `WorkspaceError('quota')`.
  Folder rows (`mkdir`, the parent of a move) are capped at `MAX_FOLDERS`; a preview put is refused (`not-found`) unless
  a revision of that drawing has the rev or scene hash, so the kept history bounds previews.
- `watch` is per process: a second instance during a rollout does not see the first's writes.

- The guard refuses an access token (`src/tokens`) on `/api/auth/*` and `/api/account/*`: a route only a signed-in
  person may call goes under them (`SESSION_PATHS`). `/api/share` and `/api/shares*` take a session or a write token
  (`PUBLISH_PATHS`); a read token is refused there, even to list.
- Publishing (`src/share`, [apps/server/docs/share.md](apps/server/docs/share.md)): a snapshot is its own object under
  `shares/`, never `drawings/`. Its sweep (03:20 UTC) keeps only what a live link names. A malformed, unknown and
  revoked id are one 404, so nothing may answer them apart.
- `githubLogin` decides who may come in, and Better Auth keeps a mapped profile value only for a writable field: its
  client routes are closed in `disabledPaths` instead. A new route that writes a user belongs there.
- Better Auth's routes are registered as `GET` and `POST`: an `.all` route loses a `GET` to the web build's `/*`.
- An account is deleted only after every purger of `src/account/purge.ts` ran, and never while none is registered: a
  store of user data registers one at boot.
- Without `TRUSTED_PROXY_HEADERS` every client shares one rate-limit bucket per path.
- After a change of `src/db/*-schema.ts` run `bunx drizzle-kit generate` in `apps/server`; after a rebase over another
  migration delete yours and generate again. The first migration says `CREATE SCHEMA IF NOT EXISTS`, edited by hand.

- `openapi.json` (hosted mode's routes, which hold local mode's) is committed and a test fails on drift: `bun run --cwd apps/server spec` rewrites it.
- A route with a `response` map takes its whole answer list from it: `@elysia/openapi` drops `detail.responses`. A
  200 that is no JSON is a titled `t.Unknown` with `$schema` (without it the generator drops the answer) that
  `src/http/openapi.ts` maps to its content type. `drawRoutes` documents those two answers in `detail.responses`
  instead, with no `response` map; this server passes `mediaTypes: false`, because `checkContract` reads `response`.
- `make image` is not part of `make check`; its install omits peers and hoists, so a new
  runtime dependency of the package goes in `dependencies`.

## Web app (`apps/web`)

Anonymous use is the default and needs no server. `/api/config`, read once with a 1.5 s timeout (`src/queries/hosted.ts`),
says whether this origin has accounts or serves a folder (local mode); any other answer is the browser-only app.
`useWorkspace` then picks the server's http Workspace for a signed-in user or a folder, else the IndexedDB one, and the root route settles that before a page renders. A
session that changes under the page reloads it, as basalt-ui keeps one store per key for the page; a signed-in user's
tabs, recents and tree state go through `accountStorage` (`src/lib`), so a new store that holds drawing ids is named there. The app imports no `basalt-ui-draw/{elysia,node}`. Its other server calls are the
account page's (`src/queries/account.ts`, and its list of links) and publishing's (`src/queries/share.ts`: `/d/<id>`'s Share shows when `/api/me`
answers, and `/s/<id>` reads a snapshot). Vite aliases the package to its
`src`, so `basalt()` sees only imports under `apps/web`: a basalt part that a package file imports goes in `src/parts.ts`. The editor's fonts are copied into the ignored `public/draw-assets` by
`bun run fonts`, which `build` and `dev` run.

An app test registers its own DOM for its file alone (`registerDom` of `tests/setup/dom.ts`); `tests/mounts.test.tsx` imports `core` and the shared test `storage` before it: without `--parallel` the files share one process, and `core` captures `setTimeout` at load, so one loaded under happy-dom hangs the fs and server tests after it.

## Deploy and verify

The web app is live at https://draw.basalt-ui.com on a Cloudflare Worker (`infra/`, Alchemy, stack `draw`, stage `prod`
only). A push to master that touches `apps/web`, `packages/basalt-ui-draw`, `infra` or `bun.lock` deploys it through
`.github/workflows/deploy-web.yml`; `make deploy` runs nothing, and nobody deploys by hand. `infra/worker.ts` runs first
only for `/api/*` and answers 404 with `x-draw-api: off` until the repository variable `API_ORIGIN` is set. Topology,
secrets and rollback: [docs/hosting.md](docs/hosting.md).

`make version` prints the commit the live app was built from, read from `/commit.txt`. `make verify`
(`scripts/verify-web.sh`) needs `/`, a deep link and `/commit.txt` to answer, the served commit to be an ancestor of
`origin/master` with no deploy path changed since, and `/api/health` to be 200 or `x-draw-api: off`. It runs after the
deploy finishes, so right after a merge it fails until the workflow is green.

## Release

The npm package ships by `make release PKG=basalt-ui-draw`, never by a merge: [docs/release.md](docs/release.md). Nobody
dispatches `release.yml` or `publish.yml` by hand. A user-visible change of the package adds a changie fragment
(`bunx changie new --projects basalt-ui-draw`). The first release is 0.1.0; while the major is 0 a breaking commit
bumps the minor.

## Gotchas

- **What each area of `packages/basalt-ui-draw/src` may import** (`tests/core/boundary.test.ts` enforces it):
  - `core`: its own files and declared `dependencies` only; no `node:`, no `bun:`, and none of `window`, `document`,
    `navigator`, `localStorage`, `sessionStorage`, `indexedDB`, `Buffer`, `Bun`, `Deno`, `process.` (it runs in a browser, a
    server and a worker). A dependency the core needs goes in `dependencies`, never in `peerDependencies`.
  - `http`, `browser`, `react`: no `node:` or `bun:`.
  - `node`, `cli`: no `react`, `react-dom`, `basalt-ui` or `@excalidraw/*`.
  - `elysia`: no `react`, `node:` or `bun:`.
  - The root export (`src/index.ts`) re-exports core only.
- **The CLI** (`src/cli`) is published to run under Node 22, so it uses no `Bun.` API. A content write goes through
  `saveDrawing`, and every error is one line that ends with the next command to run.
- **The remote verbs** (`src/cli/commands/remote.ts`) talk to a hosted instance through the http Workspace. A token comes
  by stdin or env only, is stored 0600 with the origin it is for and is sent nowhere else; plain http only to loopback.
  The sync state (rev and scene hash per drawing) is under `XDG_STATE_HOME`, never in the folder. Nothing is merged.
- **The shipped skill** (`packages/basalt-ui-draw/skill/SKILL.md`) is what an agent knows of the CLI: a change to a verb's
  behaviour or to a patch operation is written there too. `tests/cli/skill.test.ts` holds the verbs it quotes and its budgets.
- **Render, check, mermaid** (the choices are `docs/spikes/render.md`): `renderDrawing` (`src/node/render.ts`) drives
  `export-page/`, bundled by `scripts/build-export-page.mjs` into `dist/export`, so a run from source needs a build. The
  page is served from memory and every other request is refused; its fonts come from the installed editor, and
  Chromium is killed, not closed (closing Google Chrome takes 10 s). `check` and `mermaid` run `@excalidraw/cli` under
  Node (`src/cli/excalidraw.ts`), about 11 s each with Google Chrome. Both take `EXCALIDRAW_BROWSER_PATH`.
- **The editor** (`@excalidraw/excalidraw`) is imported by `src/react/canvas/engine.ts` and `export-page/` alone, in
  `engine.ts` lazily; every other file in `src` imports it as `import type`, so a route that does not mount `DrawCanvas` requests none of it. Its
  stylesheets are switched off after the last editor unmounts (`canvas/isolation.ts`), because they declare custom
  properties on `:root`. A part adds editor props through `mergeCanvasProps`, never by editing `DrawCanvas`.
  `budgets.json` holds the lazy chunk's gzip sizes (the spike's numbers times 1.05) and
  `tests/browser/canvas-browser.test.ts` builds `fixtures/canvas-host`, so it needs Chrome.
- **Save** (`src/react/save`): `createAutosaver` holds the logic and the `useAutosave` hook wires it; both take the editor
  module as a function (`engine`) and a `Clock`, so `tests/react/save-support.tsx` runs them on a fake API, a fake
  engine and a clock the test moves. A scene is told by `hashOf` (visible elements, files an image uses; `appState` never).
  The installed editor has no `exportToBlob`: the preview is `exportScene({ type: 'png' })`.
- **The note card** is an embeddable element with `customData.noteId` and a `note:<id>` link, drawn by `renderEmbeddable`
  (`useNoteCardProps(host)` gives the props; a host that sets `validateEmbeddable` or `renderEmbeddable` itself makes
  `mergeCanvasProps` throw). The editor's export cannot draw it (spike M5), so `registerNoteCardExport(host)` swaps each card
  for a PNG title card in the export copy only; its transform is synchronous, so every export path of a host awaits `prepare(elements)` and then calls `runExportTransforms`; the editor's own export menu does neither.
  `NOTE_CARD_EXPORT` is the spike's outcome and `tests/browser/notecard-browser.test.ts` fails if the spike table differs.
- **Phone and touch** (`src/react/phone`): under 600 px `DrawDocument` opens in view mode behind `EditToggle`, and the
  chrome draws no tool while the editor is in view mode. `phone.css` loads with the editor and overrides its sizes for a
  coarse pointer; its phone toolbar, inline `More tools` width and own leave-view-mode button are patched by class,
  so `tests/browser/phone-browser.test.ts` is what an editor bump has to pass.
- **Files** (`src/react/files`): a host composes them (`fixtures/canvas-host/src/files.tsx`). `useImageCap` returns canvas
  props the host must pass: without them the editor itself scales each inserted image to 1440 px and refuses one over
  4 MB. It touches only files made after it attached, so opening a drawing never changes it. `useDropImport` claims
  drawing and library files by extension on the host element; a picture with an embedded scene is left to the editor,
  which loads that scene. `ExportDialog` is rendered outside the editor's menu (the menu unmounts when it closes) and its
  `.excalidraw` file skips the export transforms.
- **Home** (`DrawHome`, `src/react/home`): its favourites are the tree's (`treePrefs('draw')`), one list. A route that
  opens a drawing calls `recordOpened(id)` from an effect under the `DrawProvider`, whose storage the recents then use.
  Like the chrome, its basalt parts (`page`, `table`, `controls`, `ui/{button,card,dialog,document-list,input,menu,
  segmented,skeleton}`) are imports a host's Tailwind must be told of.
- **The chrome** (`src/react/chrome`) is a child of the editor, so the engine's own menu, footer and welcome screen are
  the ones replaced, and it reaches the editor through the `engine` and `api` that `DrawCanvas` hands it, never an
  import. Its toolbar and panel sit at `z-3`: above the canvas (2), below the editor's own layer (4) that holds the menu's
  popup. A host's Tailwind needs the basalt parts the chrome imports (`fixtures/canvas-host/src/parts.ts` lists them,
  because `basalt()` reads only the imports under its Vite root).
- **Tabs** (`src/react/DrawTabs.tsx`, `tabs/tab-state.ts`): the route says which drawing is shown (`activeId`), and the
  strip only asks the host to navigate. A move rewrites the stored ids in `createDrawActions`, not in the strip, which
  may not be mounted; a trashed or missing drawing is read from the listing, never stored. A tab closes only after
  `session.documents` (filled by `DrawDocument`) says its drawing is saved; the one exception is a drawing gone for
  good, which takes no save: its tab closes with a toast that the last changes were lost. Reopening is the strip's list-menu
  item (`menuActions`) and also a palette command (`drawTabCommands`), both from one action; a gone drawing's tab is
  `removed` (struck), and a trashed one's menu holds Restore.
- **Live view** (`src/react/live`): `useLive` only triggers; the merge is the autosaver's `pull`, which owns the base
  rev. Give `useLive` the editor's API from `onInitialize` on, never from `onApi`: `initialData` is applied after it.
  The merge is `reconcileElements`, so a writer removes an element by tombstone (`applyOps` delete): one dropped from
  the array comes back with the next save.
- **History** (`src/react/RevisionPanel.tsx`, `history/`): a restore is an ordinary save of the old elements under
  higher versions (`restoreDoc`). A save drops deleted elements while an open editor keeps them, so the autosaver's merge
  discards a tombstone the base revision already lacks; without that a restored element stays deleted on the canvas.
- A browser test takes Chrome from `tests/browser/chrome.ts` and passes Vite `--bypass-lock`: the files run at once.
- A React test imports `tests/setup/dom.ts` as its first line. No bunfig preload registers it, so core, node and cli
  tests never see a DOM.
- The agent drawing eval is `packages/basalt-ui-draw/docs/eval/` (ten tasks, seeds, review brief, baseline) and
  `scripts/eval.ts`; `baseline.md` says how a run is made. It is outside `make check` but for the script's own test.
- A spike lives in `spikes/<name>/`, outside the workspaces and outside `make check`, with its table in
  `docs/spikes/<name>.md`.
- Ideas and formats come only from excaliself, ExcaliDash, the Obsidian plugin and excalidraw-full. Copy no code.
- The drawing tree's state is one `treePrefs('draw')` store per page, which basalt-ui caches by key: the storage of the
  first `DrawProvider` is the page's for good, and the React tests share `tests/react/support.tsx`'s `storage` for it.

<!-- basalt:begin 3.37.0 -->

## basalt-ui (managed — do not hand-edit)

Refreshed by `basalt-ui sync`, profile `app`. Edit `DESIGN.md`, not this block.

**Precedence** (highest wins): `DESIGN.md` > the `basalt-*` rules > the `basalt-*` skills > any other skill or general design advice. Restraint over a bold aesthetic; basalt charts over general charting advice.

**Installed:** the `basalt-*` rules in `.claude/rules/` (Claude Code loads each by its paths; any other agent reads the one whose paths match before it edits); skills `/basalt-design`, `/basalt-charts`, `/basalt-app` in `.claude/skills/` (Claude Code); the `basalt-design-reviewer` subagent.

**Feedback and icons.** A command's result is a `notify` toast, never a line in the page flow; a result that must stay is inline. An action button takes an icon (`lucide-react`).

**Run the local bin** (`./node_modules/.bin/basalt-ui`; in a workspace the app package's), never `bunx`, `init` included. **The edit hook.** `.basalt/hook.mjs` lints each edit in Claude Code as it is written and refuses an edit of a managed file. `bun run check` is the gate.

**A defect in basalt-ui:** send it with a minimal reproduction (file, command, output) to the tracker in `bugs.url` of `node_modules/basalt-ui/package.json`. Never patch it locally: no edit under `node_modules`, no local copy of a part, and a waiver only where the `basalt-*ui` rule allows one.

<!-- basalt:end -->
