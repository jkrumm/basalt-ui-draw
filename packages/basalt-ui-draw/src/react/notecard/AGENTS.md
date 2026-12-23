# packages/basalt-ui-draw/src/react/notecard — Agent Instructions

Read this with the package's `AGENTS.md` and `src/react/AGENTS.md`. Paths are from the package root (`packages/basalt-ui-draw/`).

## Gotchas

- **The note card** is an embeddable element with `customData.noteId` and a `note:<id>` link, drawn by `renderEmbeddable`
  (`useNoteCardProps(host)` gives the props; a host that sets `validateEmbeddable` or `renderEmbeddable` itself makes
  `mergeCanvasProps` throw). Every way of opening a card is `NoteHost.open`: its title and button, and `onLinkOpen` of the same props for the editor's link badge and a click in view mode (a `note:` link is default-prevented; any other is left to the editor). The editor's export cannot draw it (spike M5), so `registerNoteCardExport(host)` swaps each card
  for a PNG title card in the export copy only; its transform is synchronous, so every export path of a host awaits `prepare(elements)` and then calls `runExportTransforms`; the editor's own export menu does neither.
  `NOTE_CARD_EXPORT` is the spike's outcome and `tests/browser/notecard-browser.test.ts` fails if the spike table differs.
