/// <reference types="vitest" />
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // Spell check dictionaries: their packages export a Node loader only, so the
      // .aff / .dic files are reached by path and shipped as assets, fetched when used.
      '@dictionaries': fileURLToPath(new URL('./node_modules', import.meta.url)),
    },
  },
  // Hyphenation patterns (lib/type/hyphenate.ts) are CommonJS, fetched by language when first used: pre-bundled so the dev server can serve them as modules.
  optimizeDeps: {
    include: [
      'hyphen/hyphen.js',
      'hyphen/patterns/en-us.js',
      'hyphen/patterns/en-gb.js',
      'hyphen/patterns/de-1996.js',
      'hyphen/patterns/fr.js',
      'hyphen/patterns/es.js',
      'hyphen/patterns/nl.js',
    ],
  },
  // The message catalogues are large flat JSON: shipped as a string to parse, which a browser does faster than it reads an object literal.
  json: { stringify: true },
  build: {
    // Dictionaries are fetched when their language is first used: never inlined into the
    // startup code, however small (the English affix files are under Vite's 4 kB limit).
    assetsInlineLimit: (file) => (/\.(aff|dic)$/.test(file) ? false : undefined),
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test/setup.ts',
    include: ['src/**/*.test.{ts,tsx}', 'collab-server/**/*.test.ts'],
  },
})
