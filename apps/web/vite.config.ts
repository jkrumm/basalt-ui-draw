// oxlint-disable import/no-default-export -- Vite reads its config from the default export
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import { basalt } from 'basalt-ui/vite'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'
import { BEFORE_SEND } from './src/lib/traffic'

// The app aliases the workspace package to its src/, one mapping for every subpath
// (basalt-ui-draw/react -> <src>/react), so a change of the package shows without a build.
const drawSrc = fileURLToPath(new URL('../../packages/basalt-ui-draw/src', import.meta.url))

// dist/commit.txt names the commit a deploy was built from: `make version` and `make verify` read it.
const commitFile = (): Plugin => ({
  name: 'draw-commit-file',
  apply: 'build',
  generateBundle() {
    // The server image builds the app from a copy with no .git: no commit file there, and the image does not read one.
    let commit: string
    try {
      commit = execFileSync('git', ['rev-parse', 'HEAD'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim()
    } catch {
      return
    }
    this.emitFile({ type: 'asset', fileName: 'commit.txt', source: `${commit}\n` })
  },
})

// The public instance counts visits; a build with no website id (self-hosted, local) carries no tracker. The stub
// drops every send until main.tsx sets the real function, so no uncut URL leaves if the app fails to start.
const visitCounter = (websiteId: string): Plugin => ({
  name: 'draw-visit-counter',
  apply: 'build',
  transformIndexHtml: () =>
    websiteId === ''
      ? []
      : [
          { tag: 'script', children: `window.${BEFORE_SEND}=()=>null`, injectTo: 'head' },
          {
            tag: 'script',
            attrs: {
              defer: true,
              src: 'https://umami.jkrumm.com/p.js',
              'data-website-id': websiteId,
              'data-domains': 'draw.basalt-ui.com',
              'data-before-send': BEFORE_SEND,
            },
            injectTo: 'body',
          },
        ],
})

export default defineConfig({
  resolve: { alias: { 'basalt-ui-draw': drawSrc } },
  plugins: [
    // tanstackRouter must precede the React plugin: it writes src/routeTree.gen.ts and splits route files first.
    tanstackRouter({ target: 'react', autoCodeSplitting: true }),
    react(),
    tailwindcss(),
    commitFile(),
    visitCounter(process.env['DRAW_UMAMI_WEBSITE_ID'] ?? ''),
    ...basalt({
      themeColor: 'auto',
      app: {
        name: 'Draw',
        shortName: 'Draw',
        description:
          'Draw diagrams in the browser with an Excalidraw editor. No account needed: drawings stay on this device.',
        display: 'standalone',
        seo: { url: 'https://draw.basalt-ui.com/' },
      },
    }),
  ],
})
