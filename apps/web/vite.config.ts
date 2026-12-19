// oxlint-disable import/no-default-export -- Vite reads its config from the default export
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import { basalt } from 'basalt-ui/vite'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

// The app aliases the workspace package to its src/, one mapping for every subpath
// (basalt-ui-draw/react -> <src>/react), so a change of the package shows without a build.
const drawSrc = fileURLToPath(new URL('../../packages/basalt-ui-draw/src', import.meta.url))

export default defineConfig({
  resolve: { alias: { 'basalt-ui-draw': drawSrc } },
  plugins: [
    // tanstackRouter must precede the React plugin: it writes src/routeTree.gen.ts and splits route files first.
    tanstackRouter({ target: 'react', autoCodeSplitting: true }),
    react(),
    tailwindcss(),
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
