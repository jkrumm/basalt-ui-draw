import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// The smallest host of DrawCanvas: a basalt-ui page with Tailwind 4 and two views, one of which mounts it.
// oxlint-disable-next-line import/no-default-export -- Vite reads its config from the default export
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { manifest: true },
})
