# apps/web — Agent Instructions

Read this before changing anything under `apps/web/`. The root `AGENTS.md` holds `make check`, deploy and verify.

Anonymous use is the default and needs no server. `/api/config`, read once with a 1.5 s timeout (`src/queries/hosted.ts`),
says whether this origin has accounts or serves a folder (local mode); any other answer is the browser-only app.
`useWorkspace` then picks the server's http Workspace for a signed-in user or a folder, else the IndexedDB one, and the root route settles that before a page renders. A
session that changes under the page reloads it, as basalt-ui keeps one store per key for the page; a signed-in user's
tabs, recents and tree state go through `accountStorage` (`src/lib`), so a new store that holds drawing ids is named there. The app imports no `basalt-ui-draw/{elysia,node}`. Its other server calls are the
account page's (`src/queries/account.ts`, and its list of links) and publishing's (`src/queries/share.ts`: `/d/<id>`'s Share shows when the session
query (`src/queries/session.ts`) has a user, and `/s/<id>` reads a snapshot). Vite aliases the package to its
`src`, so `basalt()` sees only imports under `apps/web`: a basalt part that a package file imports goes in `src/parts.ts`. The editor's fonts are copied into the ignored `public/draw-assets` by
`bun run fonts`, which `build` and `dev` run.

The drawings page and a drawing's page each have one page bar and no second row of controls; Recent and Favorites have none. The home's (`components/home-page.tsx`) holds the filter, the sort, Grid or List, Trash and New drawing; `useHomeBar` (`src/lib/home-bar.ts`) makes handles of `useDrawHomeControls()` for it, and `DrawHome` runs with `toolbar="none"` (`inline` on Recent and Favorites, whose empty vault then keeps its New drawing). A drawing's (`draw-page.tsx`) holds History, Share (signed in) and Move to trash, over the tab strip that ends in the save state; the active tab is the one place the drawing's name shows, so a bar takes no `title` there. Only the browser store has `details` (`src/lib/details.ts`, the live element count); the server's workspace has none. Previews likewise: the browser workspace alone gets `localPreviews`, and `src/lib/sample-previews.ts` draws the seeded samples' in idle time, as no save ever does. A sample a first visit once got stays in `src/samples.ts`, or its owners are offered it for a move to the account.

Only a build with `DRAW_UMAMI_WEBSITE_ID` set (`deploy-web.yml`) carries the visit counter (`vite.config.ts`). Every URL it sends passes `cutUrl` (`src/lib/traffic.ts`): a new route with an id or a name in its path is added there.

An app test registers its own DOM for its file alone (`registerDom` of `tests/setup/dom.ts`); `tests/mounts.test.tsx` imports `core` and the shared test `storage` before it: without `--parallel` the files share one process, and `core` captures `setTimeout` at load, so one loaded under happy-dom hangs the fs and server tests after it.
