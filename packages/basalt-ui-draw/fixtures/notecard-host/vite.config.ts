import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// The smallest host of a note card: DrawCanvas with the note card's props (or without them, `?plain`), one scene of
// a note card and a plain URL embed, and the export the way a host runs it: the registered transforms, then the editor.
// oxlint-disable-next-line import/no-default-export -- Vite reads its config from the default export
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { manifest: true },
})
