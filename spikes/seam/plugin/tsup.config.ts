import { defineConfig } from 'tsup'

// The real package's build: per-file ESM, no bundling, declarations from tsc.
export default defineConfig({
  entry: ['src/**/*.ts', '!src/**/*.d.ts'],
  format: ['esm'],
  target: 'es2022',
  bundle: false,
  splitting: false,
  sourcemap: true,
  clean: true,
  dts: false,
})
