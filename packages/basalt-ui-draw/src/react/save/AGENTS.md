# packages/basalt-ui-draw/src/react/save — Agent Instructions

Read this with the package's `AGENTS.md` and `src/react/AGENTS.md`. Paths are from the package root (`packages/basalt-ui-draw/`).

## Gotchas

- **Save** (`src/react/save`): `createAutosaver` holds the logic and the `useAutosave` hook wires it; both take the editor
  module as a function (`engine`) and a `Clock`, so `tests/react/save-support.tsx` runs them on a fake API, a fake
  engine and a clock the test moves. A change is told by `hashOf` (visible elements, files an image uses) plus the page colour; no other
  `appState` counts. The editor applies an app state later, so a saver that sets the page reads its own colour until
  `onChange` reports it.
  The installed editor has no `exportToBlob`: the preview is `exportScene({ type: 'png' })`. An unmounted editor's API
  throws nothing and answers an empty scene, and one that has not initialised is empty too: the saver lets go of it on
  `onExcalidrawAPI(null)`, and saves the last scene `onChange` gave.
- **Unsaved drawings** (`save/documents.ts`): `session.documents` is one map per workspace, whichever provider shows it.
  An entry stays until its drawing is saved, and `DrawDocument` opens such a drawing with the entry's saver and no read
  (the connection may be gone); that saver takes the editor from `onInitialize` on. A move or a trash saves first and
  skips what does not save; `moveDocument` takes the entry to the new id before the `moved` event. A new
  drawing, and a renamed or moved one, never takes a held id (`create`, `relocate`, and a host's own naming), as a trashed drawing's entry outlives its name.
  While an entry is unsaved its saver keeps the `beforeunload` warning, so drop one with `dropDocument`, never with
  `documents.delete`.
- **A save keeps the stored form** (`save/stored-form.ts`): a page setting the editor starts to export is added to
  `SETTINGS` there, or a save drops the change. `canvas/nudge.ts` (undo for arrow-key moves) goes once an editor bump
  captures them; `tests/browser/stored-form-browser.test.ts` holds both. Undo and redo re-lay every bound label with the
  browser's metrics; `save/label-layout.ts` puts a stored layout back while the container's size, the text and the
  font still match, so another writer's labels do not move.
