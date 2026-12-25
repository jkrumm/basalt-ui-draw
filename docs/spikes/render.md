# Spike: render

The spike code is deleted; e860c14 is the last commit with it. The paths and rerun commands below are history: they run only in a checkout of that commit.

Does the official `@excalidraw/cli` render, convert Mermaid and lint ten fixture drawings on the dev host without an account? Plan row `draw-spike-render`; the code is in `spikes/render/`, outside the workspaces and outside `make check`.

Versions measured: `@excalidraw/cli` 1.4.0 (published 2026-12-14, MIT, Node 22 or later; the host has Node 26.15.0), `@excalidraw/excalidraw` 0.18.1 for the page, `playwright-core` 1.66.0, `pixelmatch` 8.0.0, `pngjs` 7.0.0, `vite` 8.4.4, all exact. Browser: the installed Google Chrome 159.0.8154.110, which the CLI picks without `--browser-path`. For one timing comparison, Chrome for Testing 158.0.8127.88 from the puppeteer cache.

## Table

| Measure | Result | Consequence |
|-|-|-|
| render to PNG and SVG without an Excalidraw+ account | all 10, 5 s or less each | draw-cli-render wraps the official CLI as an optional peer |
| | fails | draw-cli-render drives the package's own export page in headless Chrome (playwright-core), the same engine as the browser |
| Mermaid conversion and layout lint offline | work | wrapped as `mermaid` and `check` |
| | need the network or an account | `mermaid` runs in the export page; `check` is our own lint (overlaps, unbound arrows, text overflow) |
| pixel difference against the browser's export | 2 % or less | nothing |
| | more | docs say previews come from the browser where one saved |

## Filled

| Id | Measure | Observed | Outcome | Consequence |
|-|-|-|-|-|
| R1 | render to PNG and SVG without an Excalidraw+ account | All 20 runs exit 0 with a valid file (PNG signature; SVG parses in Chrome's DOMParser), no login, `env -i` with a new HOME. Every run took 11.06 s to 12.08 s; the slowest was fixture 02-flowchart as PNG at 12076 ms. The time is Chrome's shutdown under playwright, not the render (see below). With Chrome for Testing 158 the same 20 runs took 1451 ms at most. | fails | draw-cli-render drives the package's own export page in headless Chrome (playwright-core), the same engine as the browser |
| R2 | Mermaid conversion and layout lint offline | Under `sandbox-exec` (no outbound network except localhost; the control render of fixture 1 passed, so no proxy fallback was needed): mermaid flowchart exit 0 with 16 elements, mermaid sequence diagram exit 0 with 16 elements, check on fixture 2 exit 0 with 0 issues, check on the broken copy exit 0 with 2 warnings: `shape_overlap` (Parse and Lint) and `unbound_arrow_end` (arrow bc). | work | wrapped as `mermaid` and `check` |
| R3 | pixel difference against the browser's export | Worst of ten: 07-dark at 0.12 %; 04-freedraw-ellipse 0.02 %; the other eight 0.00 %. All ten PNGs have equal dimensions. | 2 % or less | nothing |

## Command lines

Each ran from `spikes/render/` in a clean environment, `env -i PATH="$PATH" HOME="$(mktemp -d)"`, and exited 0. Nothing is read from a login.

```sh
# render, PNG (exit 0) and SVG (exit 0); the format follows the --out extension
env -i PATH="$PATH" HOME="$(mktemp -d)" ./node_modules/.bin/excalidraw render fixtures/02-flowchart.excalidraw --out out/02.png
env -i PATH="$PATH" HOME="$(mktemp -d)" ./node_modules/.bin/excalidraw render fixtures/02-flowchart.excalidraw --out out/02.svg

# mermaid to a scene (exit 0); --out foo.png or foo.svg renders it instead
env -i PATH="$PATH" HOME="$(mktemp -d)" ./node_modules/.bin/excalidraw mermaid work/flow.mmd --out work/flow.excalidraw

# check (exit 0 with warnings; exit 1 on an error, or on any issue with --strict); prints {"issues": [...], "total": n}
env -i PATH="$PATH" HOME="$(mktemp -d)" ./node_modules/.bin/excalidraw check work/02-flowchart-broken.excalidraw

# the same four under no network (R2)
sandbox-exec -p '(version 1)(allow default)(deny network-outbound)(allow network-outbound (remote ip "localhost:*"))' env -i PATH="$PATH" HOME="$(mktemp -d)" ./node_modules/.bin/excalidraw check work/02-flowchart-broken.excalidraw
```

`excalidraw render|mermaid|check` takes `--browser-path <path>` (or `EXCALIDRAW_BROWSER_PATH`), `--timeout <ms>` and `--fonts-url`; `render` and `mermaid` also take `--scale`, `--padding` (default 20), `--theme`, `--transparent`, `--frame-id` and `--all-frames`. The summary goes to stdout as JSON (`path`, `mimeType`, `width`, `height`, `frameId`); `--out -` writes only the image.

## How it was measured

- `fixtures.ts` writes ten made-up scenes into `fixtures/`, each under 20 KB (the largest, the 200-rectangle grid, is 19852 bytes). `measure.ts [r1|r2|r3]` runs the measures and writes `out/results.json` (not committed); it needs the installed Google Chrome, and takes `CHROME_FOR_TESTING=<binary>` for the comparison run.
- R1: each fixture to PNG and to SVG, one run after the other, wall clock of the spawned process. SVGs are parsed with Chrome's `DOMParser` (no parser error, root `svg`).
- R2: the flowchart and the sequence diagram are five-line Mermaid files written by `measure.ts`. The broken copy of fixture 2 moves Lint onto Parse and unbinds the end of the arrow from Parse to Render. Chrome started under `sandbox-exec`, so the proxy fallback was not used.
- R3: `export-page/` is a Vite page that calls `exportToBlob` of 0.18.1 (scale 1, background on, no embedded scene, padding 20 as the CLI defaults), fonts from a static server of `measure.ts`, the PNG read back through the page. The scene's own `appState` (background colour, dark mode) is passed through. `pixelmatch` threshold 0.1, percent = differing pixels over the CLI image's pixel count.

## Findings the later rows need

- **R1 failed on time only, and the time is not the CLI's.** Playwright with the installed Google Chrome 159 launches in 0.2 s and opens a page in 0.2 s, then `browser.close()` takes 10.4 s; with Chrome for Testing 158 launch is 0.7 s and close 0.5 s. `chrome --headless --dump-dom` run by hand exits in 1 s, so the stall is in the shutdown that playwright drives. Those four timings (launch, page, close, and the hand run of `chrome --headless --dump-dom`) were measured once by hand with a throwaway playwright script that is not committed; `measure.ts` records only the wall clock of each CLI run, so rerun them before relying on the cause. The CLI's render itself is fast: with Chrome for Testing every one of the 20 runs took 1451 ms or less and exited 0 (`--browser-path` or `EXCALIDRAW_BROWSER_PATH`). The table row applies the rule as written (the installed Chrome, 5 s), so the consequence is the export page. The page launches Chrome through the same playwright-core, so it needs the same care: launch a browser that closes fast, or do not wait for the close.
- **R2 and R3 say the CLI's own engine is the browser's.** Mermaid and `check` ran offline with exit 0, and the CLI's PNGs equal the page's at 0.12 % or less. So `mermaid` and `check` are wrapped as the table says, and each wrapped call costs the browser start of the CLI (about 11 s with the installed Chrome, about 1 s with Chrome for Testing).
- **Check exits 0 on warnings.** `shape_overlap` and `unbound_arrow_end` are warnings; only an error or `--strict` exits 1. `excalidraw check --help` says `--strict` exits 1 on any issue; no run here used it. A wrapped `check` needs `--strict` where an overlap must fail a run.
- **Offline covers the fonts only partly.** R1 ran with the network. Under `sandbox-exec` only fixture 1 was rendered (Latin text); the CJK fonts of fixture 10 may come from the network unless `--fonts-url` names a local folder. Not measured.
- **Dark mode.** Fixture 7 sets `exportWithDarkMode` and a dark `viewBackgroundColor`; both PNGs come out with a light grey-blue background and a light blue shape, and they agree to 0.12 %, the worst of the ten. Not a difference between the CLI and the page; why the export looks like that was not examined.
- **Build output.** The page is built by `vite build` through its JS API in `measure.ts` into `dist/export-page` (gitignored), with the package's `dist/prod/fonts` copied beside it and `EXCALIDRAW_ASSET_PATH` set to `/`, so no font comes from a CDN. The bundle is large (over 500 kB chunks) and Vite warns about `use client` directives of the package's dependencies; neither matters here.
