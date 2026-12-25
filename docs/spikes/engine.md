# Spike: engine

The spike code is deleted; e860c14 is the last commit with it. The paths and rerun commands below are history: they run only in a checkout of that commit.

Which Excalidraw build does the package pin, and what do its parts have to own? One app in `spikes/engine/` (Vite 8, React 19, Tailwind 4 through `@tailwindcss/vite`, `basalt-ui` 3.56.0; the results were measured on 3.35.0) runs the same source against three builds and writes `spikes/engine/results/<version>.json` for each. Outside the workspaces and outside `make check`; the dependency is not added to `packages/basalt-ui-draw` here.

Versions, chosen by the rule of the plan row on 2026-12-19: Bun's release-age cooldown refuses anything younger than 3 days, so the newest `next` build, 0.18.0-6917251 (published 2026-12-17), is not installable before 2026-12-20 and is not measured.

| Version | Published | Role |
|-|-|-|
| 0.18.0-0d9da45 | 2026-12-12 | A: the newest `0.18.0-<hash>` build past the cooldown |
| 0.18.0-4372494 | 2026-12-04 | B: the newest build at least 7 days before A |
| 0.18.1 | 2026-04-20 | C: the release |

| Measure | Result | Consequence |
|-|-|-|
| `next`: toolbar and properties panel replaceable through documented props, and the same code runs on two hashes a week apart | yes | pin that hash exactly; draw-part-chrome builds basalt toolbar and panel |
| | no | pin 0.18.1; draw-part-chrome recolours by CSS variables and owns only MainMenu, WelcomeScreen, Footer, top-right |
| computed styles of html and body before mount against after unmount, with layer scoping and restore | 0 properties differ | draw-part-canvas ships scoping |
| | any differ | draw-part-canvas mounts the editor in a same-origin iframe |
| Tailwind preflight inside the editor: 12 UI states against the reference build | no visible difference | nothing |
| | differences | draw-part-canvas ships a reset sheet scoped to the editor root |
| lazy chunk gzip JS and CSS, fonts self-hosted | the numbers | budgets in draw-part-canvas are the numbers plus 5 % |
| embeddable drawn by renderEmbeddable, in exportToSvg | rendered | draw-part-notecard exports as is |
| | placeholder | draw-part-notecard exports a title card image |

Pin: 0.18.0-0d9da45

## Filled

| Id | Measure | Observed | Outcome | Consequence |
|-|-|-|-|-|
| M1 | `next`: toolbar and properties panel replaceable through documented props, and the same code runs on two hashes a week apart | A and B: `ui={false}` removes the editor's toolbar and panel (11 selectors, 0 nodes; with the editor UI on the same selectors match 2 toolbar nodes and 3 panel nodes); the basalt toolbar drew rectangle, arrow and text by pointer; the basalt panel set `strokeColor` to `#e03131` in `getSceneElements()`; source SHA-256 identical across the three runs. C: toolbar and panel stay in the DOM | yes | pin that hash exactly; draw-part-chrome builds basalt toolbar and panel |
| M2 | computed styles of html and body before mount against after unmount, with layer scoping and restore | A: 50 differ (25 custom properties on each of html and body, all from the editor stylesheet's `:root` rules); 0 attributes and 0 standard properties differ; with the sheet removed after unmount, 0 differ | any differ | draw-part-canvas mounts the editor in a same-origin iframe |
| M3 | Tailwind preflight inside the editor: 12 UI states against the reference build | A: 12 of 12 states differ, 0.31 % to 9.58 % of pixels (limit 0.1 %); every overlay state is asserted open before its shot; two reference shots of one state differ by 0 pixels | differences | draw-part-canvas ships a reset sheet scoped to the editor root |
| M4 | lazy chunk gzip JS and CSS, fonts self-hosted | A: JS 523289 bytes in 3 files, CSS 30705 bytes in 1 file; plus 5 %: JS 549454, CSS 32241; 0 requests to another origin | 523289 JS, 30705 CSS | budgets in draw-part-canvas are the numbers plus 5 %: 549454 JS, 32241 CSS |
| M5 | embeddable drawn by renderEmbeddable, in exportToSvg | A: the card renders in the live editor (1 `NOTE-CARD` node); the SVG has the frame, the link as text and an anchor, no `NOTE-CARD`; with `renderEmbeddables: true` it holds an `iframe` of the link in a `foreignObject`, still no `NOTE-CARD` | placeholder | draw-part-notecard exports a title card image |

## M1: toolbar and panel on `next`

Same source on A, B and C (`sourceSha256` in all three result files is identical). The editor gets `ui={false}`, `UIOptions` with every `canvasActions` entry off and `tools.image` off, `renderTopLeftUI` and `renderTopRightUI` returning null, and both `onExcalidrawAPI` (next) and `excalidrawAPI` (0.18.1) as props. The basalt toolbar (`setActiveTool`) and panel (`updateScene` on the selected elements) are Tailwind buttons around it.

- A and B: no editor toolbar or panel node before drawing and after selecting the rectangle; a positive control with the editor UI on finds 2 toolbar nodes and 3 panel nodes with the same selectors; the pointer drew rectangle, arrow and text; the panel changed `strokeColor` to `#e03131`.
- C: `ui` does not exist, the toolbar (`.App-toolbar`, `.shapes-section`) is in the DOM and the properties panel (`.selected-shape-actions`) appears on selection; the basalt toolbar's drags land on the editor's own UI (only the text element was drawn). The two parts cannot be hidden on 0.18.1.
- API breaks to carry into draw-part-canvas: next builds do not export `exportToSvg` and `exportToBlob` from the package root (use `exportScene({ data, type: 'svg' | 'png', config })`); the API callback prop is `onExcalidrawAPI`; `ui` takes a boolean or `{ enabled }` / `{ disabled }`.

Commands: `cd spikes/engine && bun install && bun measure.ts 0.18.1 0.18.0-4372494 0.18.0-0d9da45` (each version: `bun add -E @excalidraw/excalidraw@<version>`, fonts copied from `dist/prod/fonts` to `public/excalidraw/fonts`, `vite build`, Chrome 159.0.8154.110 through `playwright-core` with `channel: 'chrome'`; the script serves `dist` itself and stops the server). `bun measure.ts --only=M1 <version>` runs one measure.

## M2: html and body before mount against after unmount

Snapshot of every computed property (indexed, custom properties included) and of `class`, `dir`, `lang`, `style` on html and body. The page is fixed-size, the editor's CSS is imported as `@import "@excalidraw/excalidraw/index.css" layer(excalidraw)` with `@layer excalidraw, theme, base, components, utilities;` first in `styles.css`, and `open()` saves the four attributes of both nodes before the editor renders while `close()` restores them after the unmount.

- While open: html gets `dir` and `unicode-bidi` (plus the custom properties below). The restore hook removes the `dir` attribute: after unmount, 0 attributes and 0 standard properties differ.
- After unmount: 50 differ, 25 names on each of html and body: --sab, --sal, --sar, --sat, --zIndex-canvas, --zIndex-canvasButtons, --zIndex-cursorHint, --zIndex-eyeDropperBackdrop, --zIndex-eyeDropperPreview, --zIndex-fileDropOverlay, --zIndex-hyperlinkContainer, --zIndex-interactiveCanvas, --zIndex-layerUI, --zIndex-modal, --zIndex-popup, --zIndex-svgLayer, --zIndex-toast, --zIndex-ui-bottom, --zIndex-ui-context-menu, --zIndex-ui-library, --zIndex-ui-main-menu, --zIndex-ui-styles-popup, --zIndex-ui-top, --zIndex-viewportStatusFrame, --zIndex-wysiwyg. They are declared on `:root` by the editor's stylesheet; a layer does not scope a `:root` rule, and a lazy chunk's stylesheet stays loaded. Removing the stylesheet after unmount gives 0 differing, so no script write is left.
- B gives the same 50, C gives 32 (its older sheet declares fewer). The outcome follows the rule of the row (any count above 0). Revert: if the owner rules custom properties on `:root` harmless, edit this row and the outcome becomes `0 properties differ`.

## M3: Tailwind preflight against the reference build

Reference = `reference.html` of the same Vite build: the same editor and version, plain editor CSS, no Tailwind, no basalt-ui CSS. Both pages run the editor's default UI at 1280 x 800, device scale 1, `.excalidraw` screenshotted with animations off, `pixelmatch` threshold 0.1, fonts self-hosted. The 12 states: empty canvas light and dark, rectangle tool, selected rectangle with its panel, text being edited, main menu, welcome screen, library sidebar, colour picker, context menu, command palette, image export dialog. The rectangle is created through the API with a fixed seed so both pages draw the same strokes.

| State | A: app vs reference, % pixels | A: reference vs reference, % |
|-|-|-|
| empty-light | 0.3138 | 0 |
| empty-dark | 0.3104 | 0 |
| rectangle-tool | 1.5164 | 0 |
| selected-rectangle | 1.9672 | 0 |
| text-editing | 1.3076 | 0 |
| main-menu | 0.5684 | 0 |
| welcome-screen | 1.3267 | 0 |
| library-sidebar | 0.3328 | 0 |
| colour-picker | 4.1976 | 0 |
| context-menu | 3.0818 | 0 |
| command-palette | 3.6382 | 0 |
| image-export-dialog | 9.5812 | 0 |

Worst state: 9.5812 % (image export dialog) (limit 0.1 %). The editor's layer sits below every Tailwind layer, as the row says, so preflight wins over the editor's rules. Before each shot the run asserts that the state is on screen (the dialog, menu, sidebar, popover or panel exists inside `.excalidraw`, or the active tool is the rectangle) and fails otherwise. B gives the same pattern (0.31 % to 9.58 %); C has 11 states, its package exports no `CommandPalette`, so that state is not measured there (0.35 % to 9.43 %). Shots and diff images are written to `spikes/engine/shots/` (ignored by git); what in each state differs is not attributed here.

## M4: lazy chunk size and origins

Page loaded, `networkidle`, then the editor opened by a click and a text element added (so the editor requests its fonts); every request after the click is the lazy set. JS and CSS files of that set, each `gzip -9` (Node `zlib`, level 9), summed separately; every file is in the build manifest.

- JS (3 files): prod-Cql03yDp.js 521927, en-XRCQ4ZHK-BZBnH9Kh.js 385, roundRect-De-q2qkR.js 977.
- CSS (1 file): editor-C9wCaWHc.css 30705.
- Requests to another origin: 0. Fonts: `/excalidraw/fonts/Excalifont/...woff2` from `public/excalidraw` (`window.EXCALIDRAW_ASSET_PATH = '/excalidraw/'` before the import); the editor stylesheet also bundles its own UI font into `/assets/`.
- Chunks the editor loads only on use (code editor for diagrams, other locales) are not in the set and not in the budget.
- For comparison: B JS 507624, CSS 30617; C JS 360808, CSS 22202.

## M5: embeddable in export

A scene with one embeddable (`link` an app URL, `customData.noteId` = `42`) arrives as `initialData`; `renderEmbeddable` returns a card with the text `NOTE-CARD`. In the live editor the card is in the DOM. The export (`exportToSvg` on C; `exportScene` with `type: 'svg'` on A and B) is a pure function of the elements and cannot call the React render prop: its SVG draws the frame, the link text and an anchor. With `renderEmbeddables: true` it embeds an `iframe` of the link, not the card. The PNG export succeeds (12331 bytes on A); its pixels are not inspected.

## Reproduce

```sh
cd spikes/engine && bun install
bun measure.ts 0.18.1 0.18.0-4372494 0.18.0-0d9da45
```

The last version in the list stays installed; `package.json` and `bun.lock` pin A.
