#!/usr/bin/env bun
/**
 * Copies the editor's fonts (every folder but the GPL-era Liberation, the CJK one included) into `<dir>/fonts`.
 *
 *   bun node_modules/basalt-ui-draw/scripts/copy-fonts.mjs <dir>
 *
 * The host's build runs it for the directory `DrawCanvas`'s `assetPath` points at (default `/draw-assets/`,
 * so `public/draw-assets`). The package tarball carries no fonts: 13 MB, 12 of them CJK, fetched only when a
 * drawing uses them.
 */
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

const target = process.argv[2]
if (target === undefined) {
  console.error('usage: copy-fonts.mjs <dir>')
  process.exit(1)
}

const FONTS = join('node_modules', '@excalidraw', 'excalidraw', 'dist', 'prod', 'fonts')

/** The editor's Liberation Sans is the 1.05 release, GPL v2 with a font exception: a host gets none from here. The web app ships 2.1.5 (OFL) itself. */
const GPL_FOLDER = 'Liberation'

/** The nearest node_modules above `start` that holds the editor. */
function find(start) {
  for (let dir = resolve(start); ; dir = dirname(dir)) {
    const candidate = join(dir, FONTS)
    if (existsSync(candidate)) return candidate
    if (dirname(dir) === dir) return undefined
  }
}

const source = find(process.cwd()) ?? find(import.meta.dirname)
if (source === undefined) {
  console.error('copy-fonts: @excalidraw/excalidraw is not installed')
  process.exit(1)
}

const out = join(resolve(target), 'fonts')
mkdirSync(out, { recursive: true })
// A host that ran an older copy still holds the GPL folder: remove it, the copy will not.
rmSync(join(out, GPL_FOLDER), { recursive: true, force: true })
cpSync(source, out, { recursive: true, filter: (from) => relative(source, from) !== GPL_FOLDER })
console.log(`copy-fonts: ${source} -> ${out}`)
