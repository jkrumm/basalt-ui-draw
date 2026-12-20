# apps/web — Agent Instructions

Read this before changing anything under `apps/web/`. The root `AGENTS.md` holds `make check`, deploy and verify.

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
