#!/usr/bin/env bun
/**
 * Bundles export-page/ into dist/export: one classic script with the editor inlined, and its HTML. The fonts are
 * not copied: `renderDrawing` reads them from the installed editor at run time.
 */
import { copyFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const OUT = join(ROOT, 'dist', 'export')

// The export never sets a language, so the editor's 58 translation chunks stay out of the bundle; `percentages` is kept.
const noTranslations = {
  name: 'no-editor-translations',
  setup(build) {
    build.onLoad(
      { filter: /[\\/]excalidraw[\\/]dist[\\/](prod|dev)[\\/]locales[\\/](?!percentages-)/ },
      () => ({ contents: 'export default {}', loader: 'js' }),
    )
  },
}

mkdirSync(OUT, { recursive: true })
const result = await Bun.build({
  entrypoints: [join(ROOT, 'export-page', 'export-entry.ts')],
  outdir: OUT,
  naming: 'export.js',
  target: 'browser',
  format: 'iife',
  minify: true,
  plugins: [noTranslations],
  define: {
    'process.env.NODE_ENV': '"production"',
    'process.env.IS_PREACT': '"false"',
    // The editor resolves its workers against this; the bundle must not carry the build machine's paths.
    'import.meta.url': '"http://basalt-ui-draw.invalid/export.js"',
    // jotai reads this; a classic script has no import.meta.
    'import.meta.env.MODE': '"production"',
    'import.meta.env': '{"MODE":"production"}',
    __dirname: '"/"',
    __filename: '"/export.js"',
  },
})
if (!result.success) {
  for (const log of result.logs) console.error(log)
  process.exit(1)
}
copyFileSync(join(ROOT, 'export-page', 'index.html'), join(OUT, 'index.html'))
console.log('build-export-page: dist/export written')
