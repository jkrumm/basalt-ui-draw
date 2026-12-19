// oxlint-disable import/no-default-export -- Vite reads its config from the default export
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import { basalt } from 'basalt-ui/vite'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'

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

export default defineConfig({
  resolve: { alias: { 'basalt-ui-draw': drawSrc } },
  plugins: [
    // tanstackRouter must precede the React plugin: it writes src/routeTree.gen.ts and splits route files first.
    tanstackRouter({ target: 'react', autoCodeSplitting: true }),
    react(),
    tailwindcss(),
    commitFile(),
    ...basalt({
      themeColor: 'auto',
      app: {
        name: 'Draw',
        shortName: 'Draw',
        description: 'Draw in the browser. Drawings stay on this device.',
        display: 'standalone',
      },
    }),
  ],
})
