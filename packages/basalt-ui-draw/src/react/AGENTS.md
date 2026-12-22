# packages/basalt-ui-draw/src/react — Agent Instructions

Read this before changing anything under `src/react/`, with the package's `AGENTS.md`. Paths are from the package root (`packages/basalt-ui-draw/`).

## Gotchas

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
- **Opening** (`DrawDocument`): every drawing is fitted on `onInitialize`, before a host's own handler, so a host's
  `setViewport` wins. Until it is open, `onStatus` reports `closed` and `SaveStatus` draws nothing.
- **The note card** is an embeddable element with `customData.noteId` and a `note:<id>` link, drawn by `renderEmbeddable`
  (`useNoteCardProps(host)` gives the props; a host that sets `validateEmbeddable` or `renderEmbeddable` itself makes
  `mergeCanvasProps` throw). Every way of opening a card is `NoteHost.open`: its title and button, and `onLinkOpen` of the same props for the editor's link badge and a click in view mode (a `note:` link is default-prevented; any other is left to the editor). The editor's export cannot draw it (spike M5), so `registerNoteCardExport(host)` swaps each card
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
  segmented,skeleton,tooltip}`) are imports a host's Tailwind must be told of. The filter text lives in `session.filter`,
  so `useDrawHomeControls()` (a host's own page bar, with `toolbar="none"`) and the inline toolbar read one value; the
  `details` seam's answers are kept in `session.details`, one read per id and rev. The table draws `Name` before
  `Preview`: basalt-ui pins the entity column first.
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
  `RevisionPanel` imports `draw-context.ts`, never `DrawProvider.tsx` (which pulls the tree's store), and takes a `workspace`
  prop for a shell aside outside the provider; `tests/react/history.test.tsx` fails if its imports reach either.
- **The default page** (`theme/page.ts`): a drawing whose stored page is `#ffffff` (any case) or absent is handed to the editor as
  `transparent`, and `.excalidraw` paints `--basalt-surface` behind it, so dark mode shows the pane's colour, not #121212.
  Display only: whatever reads the scene back maps it with `storedAppState` (the autosaver's save and its preview, the
  export dialog), so the file, its `rev` and the scene hash do not move. A new place that reads `getAppState()` for
  a file or a picture does the same; `isDefaultPage` is the one predicate.
- **A preview** (`preview/PreviewImage.tsx`, `save/preview.ts`): a save stores it with no page fill when the drawing stores the default page,
  and `PreviewImage` is the one part that shows one (card, table cell, revision panel): the `bg-surface` box, and in the dark scheme
  `DARK_FILTER`, which `scripts/gen-dark-filter.ts` reads from the pinned editor's stylesheet (`make check` fails on a stale `theme/dark-filter.ts`).
  The format (`PREVIEW_FORMAT`) travels with the image through `PreviewStore`: an image of format 1 has its white page painted in, so it is
  drawn on a white box with no filter. `PreviewImage` renders spans only, so a host may put it in a paragraph. A change to what a preview contains bumps the format.
- A React test imports `tests/setup/dom.ts` as its first line. No bunfig preload registers it, so core, node and cli
  tests never see a DOM.
- **Folders** (`DrawProvider folders`): `with-drawings` is read by the tree and the home alike (`defaultFolderOf`), so they cannot disagree. Where `startLabel` cuts the start folder's path, `startTooltip` gives the whole one to the `Tree`'s `labelTooltip`. The device switch to the whole tree is `useTreeFolders` (key `draw:tree-folders`, no drawing id in it, so `accountStorage` leaves it per device).
- The drawing tree's state is one `treePrefs('draw')` store per page, which basalt-ui caches by key: the storage of the
  first `DrawProvider` is the page's for good, and the React tests share `tests/react/support.tsx`'s `storage` for it.
