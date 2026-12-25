# packages/basalt-ui-draw — Agent Instructions

Read this before changing anything under `packages/basalt-ui-draw/`. Paths are from the package root, except `docs/` and `spikes/`, which are the repo's. The React parts are in `src/react/AGENTS.md`.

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
  `saveDrawing`, and every error is one line that ends with the next command to run; an error of the hosted instance ends with the hosted page instead, since every verb would read the folder.
- **The remote verbs** (`src/cli/commands/remote.ts`) talk to a hosted instance through the http Workspace. A token comes
  by stdin or env only, is stored 0600 with the origin it is for and is sent nowhere else; plain http only to loopback.
  The sync state (rev per drawing) is under `XDG_STATE_HOME`, never in the folder. Nothing is merged.
- **The shipped skill** (`packages/basalt-ui-draw/skill/SKILL.md`) is what an agent knows of the CLI: a change to a verb's
  behaviour or to a patch operation is written there too. `tests/cli/skill.test.ts` holds the verbs it quotes and its budgets.
- **Render, check, mermaid** (the choices are `docs/spikes/render.md`): `renderDrawing` (`src/node/render.ts`) drives
  `export-page/`, bundled by `scripts/build-export-page.mjs` into `dist/export`, so a run from source needs a build. The
  page is served from memory and every other request is refused; its fonts come from the installed editor, and
  Chromium is killed, not closed (closing Google Chrome takes 10 s). `check` and `mermaid` run `@excalidraw/cli` under
  Node (`src/cli/excalidraw.ts`), about 11 s each with Google Chrome and far more on a cold start, so it passes
  `--timeout` over the official CLI's 30 s default. Both take `EXCALIDRAW_BROWSER_PATH`.
- **The looks** (`LOOKS` in `src/core/restyle.ts`) are the one home of the roughness and the font ids of the clean and hand-drawn looks: `applyLook`, `restyleScene` and the CLI's `restyle` all read them, and `tests/react/theme.test.tsx` pins them to the installed editor. Basalt black is `drawPalette().stroke` in the editor; the core and the CLI may not import basalt-ui, so `CLEAN_STROKE` is their copy, pinned equal by the same test. A restyle runs only on the owner's action, never on open.
- **Time budgets** live in `tests/setup/budget.ts`, which the `bunfig.toml` of the root, of this package and of `apps/server` preloads (bun reads only the cwd's; bun 1.5 ignores a `timeout` key there): the test timeout (120 s, a hang guard: no test outside `tests/browser/` sets its own), the Testing Library `waitFor` window and the poll window for an outside event. The suite runs on a host shared with other work, where a test is several times slower than alone: a new wait takes a budget from there, a poll returns the moment its condition holds, and a wait for a thing that may never come is written to retry, not to wait longer.
- A browser test gets its host app and Playwright's headless shell from `serveHost(buildCanvasHost)`
  (`tests/browser/canvas-host.ts`), one build per file. `buildCanvasHost` builds a copy of `fixtures/canvas-host` under `node_modules`: a step host returns
  no file, so a test writes nothing in the worktree (`basalt()` writes `.basalt/` at its Vite root).
- The agent drawing eval is `packages/basalt-ui-draw/docs/eval/` (ten tasks, seeds, review brief, baseline) and
  `scripts/eval.ts`; `baseline.md` says how a run is made. It is outside `make check` but for the script's own test.
