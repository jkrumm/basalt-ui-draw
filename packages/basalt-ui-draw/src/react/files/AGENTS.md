# packages/basalt-ui-draw/src/react/files — Agent Instructions

Read this with the package's `AGENTS.md` and `src/react/AGENTS.md`. Paths are from the package root (`packages/basalt-ui-draw/`).

## Gotchas

- **Files** (`src/react/files`): a host composes them (`fixtures/canvas-host/src/files.tsx`). `useImageCap` returns canvas
  props the host must pass: without them the editor itself scales each inserted image to 1440 px and refuses one over
  4 MB. It touches only files made after it attached, so opening a drawing never changes it. `useDropImport` claims
  drawing and library files by extension on the host element; a picture with an embedded scene is left to the editor,
  which loads that scene. `ExportDialog` is rendered outside the editor's menu (the menu unmounts when it closes) and its
  `.excalidraw` file skips the export transforms.
