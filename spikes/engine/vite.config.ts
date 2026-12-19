import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// Two pages from one source: index.html (Tailwind 4 + basalt-ui) and reference.html (no Tailwind, no basalt-ui CSS).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    manifest: true,
    rollupOptions: { input: { app: 'index.html', reference: 'reference.html' } },
  },
})
