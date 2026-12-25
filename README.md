<!-- oxfmt-ignore-start -->
<!-- about:start -->
# Basalt Draw

File-first drawing workspace around Excalidraw, in the Basalt look.

[![CI](https://github.com/jkrumm/basalt-ui-draw/actions/workflows/check.yml/badge.svg)](https://github.com/jkrumm/basalt-ui-draw/actions/workflows/check.yml) [![Scan](https://github.com/jkrumm/basalt-ui-draw/actions/workflows/security.yml/badge.svg)](https://github.com/jkrumm/basalt-ui-draw/actions/workflows/security.yml) [![npm](https://img.shields.io/npm/v/basalt-ui-draw)](https://www.npmjs.com/package/basalt-ui-draw) [![Release](https://img.shields.io/github/v/release/jkrumm/basalt-ui-draw)](https://github.com/jkrumm/basalt-ui-draw/releases) [![Licence](https://img.shields.io/github/license/jkrumm/basalt-ui-draw)](https://github.com/jkrumm/basalt-ui-draw)

[Website](https://draw.basalt-ui.com) · [GitHub](https://github.com/jkrumm/basalt-ui-draw)

Built with [Basalt UI](https://basalt-ui.com) and [RollHook](https://rollhook.com).
<!-- about:end -->
<!-- oxfmt-ignore-end -->

One package holds a UI-free core, React parts and a CLI that agents use to read, change, lint and render a drawing; a web app and a server sit beside it.

## Quick start

### A folder of drawings

```sh
mkdir -p drawings
docker run --rm -p 127.0.0.1:3000:3000 -v "$PWD/drawings:/data" ghcr.io/jkrumm/basalt-ui-draw:0.4.3
```

Open <http://127.0.0.1:3000>: the `.excalidraw` files of `./drawings` are listed there and saved there. There is no sign-in, so keep the port on `127.0.0.1`. The container writes as uid 1000, which on Linux needs a folder that user can write.

### Your own basalt-ui app

```sh
bun add basalt-ui-draw basalt-ui @excalidraw/excalidraw@0.18.0-0d9da45 react react-dom lucide-react
bun node_modules/basalt-ui-draw/scripts/copy-fonts.mjs public/draw-assets
```

Tell Tailwind to read the package's parts, in the CSS file that imports `basalt-ui/tailwind.css`:

```css
@source '../node_modules/basalt-ui-draw/src';
```

```tsx
import { createIdbWorkspace } from 'basalt-ui-draw/browser'
import { DrawCanvas, DrawProvider } from 'basalt-ui-draw/react'
import 'basalt-ui-draw/styles.css'
// The basalt parts the canvas uses, named here so basalt's Vite plugin writes their styles.
import 'basalt-ui/page'
import 'basalt-ui/ui/skeleton'

const workspace = createIdbWorkspace()

export function Drawing() {
  return (
    <DrawProvider workspace={workspace}>
      <div className="h-dvh">
        <DrawCanvas />
      </div>
    </DrawProvider>
  )
}
```

Run the app and open the page that renders `<Drawing />`. `DrawCanvas` is the editor alone and stores nothing; `DrawDocument` loads and saves a drawing the workspace holds.

`DrawHome` is the page of all drawings. Two optional seams of `DrawProvider` fill its cards and table: `previews` (a thumbnail per drawing and rev) and `details` (`get(id, rev)` answering `{ elements, summary? }`, where a host's server may write the summary); without one, that part is left out. In the browser, `createIdbPreviewStore()` from `basalt-ui-draw/browser` is such a store, and `drawStoredPreview` draws the picture of a drawing that no save made one of. `<DrawHome toolbar="none" />` leaves the filter, sort, view switch and New drawing to the host, which draws them from `useDrawHomeControls()`. For a server with the preview routes, `withHttpPreviews(workspace, options)` from `basalt-ui-draw/http` returns the workspace to use and its `previews`.

### Hosted

Open <https://draw.basalt-ui.com>. Drawings stay in your browser.

## CLI

`bunx basalt-ui-draw --help`:

```text
basalt-ui-draw <command>: a folder of .excalidraw drawings
  ls [folder] [--trash]                         list drawings: id, last change, elements
  new <id> [--from <file|->]                    create a drawing, empty or from a file or stdin
  mv <from> <to>                                move or rename a drawing
  rm <id>                                       move a drawing to the trash, kept 30 days
  restore <id>                                  bring back the newest trashed copy of a drawing
  show <id> [--rev <rev>] [--raw]               print the outline of a drawing, or its file text
  history <id>                                  list revisions, newest first: rev, time, bytes
  search <words...> [--limit n]                 find drawings by name and text: id, element, text
  apply <id> [<patch-file>|-] [--dry-run]       change a drawing with a JSON patch of operations
  restyle <id> --look clean|hand-drawn [--dry-run]  give a drawing the clean or the hand-drawn look
  import <file> [<id>]                          copy in a .excalidraw or .excalidraw.md file
  render <id> [--rev <rev>] [--as png|svg] [--scale <1-4>] [--dark] [--background <css color>|none] [--out <file>] [--preview]  draw a drawing as a PNG or SVG file and print its path
  check <id>                                    lint the layout: one line per finding, exit 1 when there is one
  mermaid <id> --from <file|->                  create a drawing from a Mermaid definition
  login [--url <origin>] [--token -]            store a hosted instance and an access token, read from stdin or the environment
  pull <id>|--all [--force]                     take drawings from the hosted instance
  push <id>|--all [--force]                     send drawings to the hosted instance
  publish <id> [--revoke]                       give a hosted drawing a read-only link, or stop sharing it
  skill [--install [--dir <skills-dir>] [--force]]  print the agent skill, or place it in a project
Flags: --root <dir> (else $BASALT_UI_DRAW_ROOT, else .), --format plain|json, --help
```

`render`, `check` and `mermaid` run the editor, which `bunx` does not install. Start them with npm's `npx`, which takes the packages beside the CLI (Node 22 or later, and an installed Chrome, Edge or Firefox):

```sh
npx -y -p basalt-ui-draw -p @excalidraw/cli@1.4.0 -p playwright-core@1.66.0 -p @excalidraw/excalidraw@0.18.0-0d9da45 basalt-ui-draw check <id>
```

In a project, install the same three packages beside `basalt-ui-draw` instead.

## Agents

`basalt-ui-draw skill` prints the agent skill the package ships; `basalt-ui-draw skill --install` places it in a project.

## File format

Drawings are standard `.excalidraw` JSON files; the Obsidian Excalidraw plugin's `.excalidraw.md` files are import only.

## Licence

Apache-2.0. The package holds no font: the editor's fonts, which `copy-fonts.mjs` copies from your install, have their own licences. `copy-fonts.mjs` leaves out the editor's Liberation Sans, the older GPL release with a font exception; the image and the web app ship 2.1.5 (OFL) themselves.
Built on [Excalidraw](https://github.com/excalidraw/excalidraw) (MIT, the Excalidraw authors); see [NOTICE](https://github.com/jkrumm/basalt-ui-draw/blob/master/NOTICE) for it and its fonts, and [the dependency licences](https://github.com/jkrumm/basalt-ui-draw/blob/master/docs/licences.md).
