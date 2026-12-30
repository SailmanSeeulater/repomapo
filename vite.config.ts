/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // Live runs on the board: the dev server passes /jaeger/* to a local Jaeger (runtime/), so
    // the page can read its traces without Jaeger allowing other origins. Dev only; the built
    // site replays a recorded file instead.
    proxy: {
      '/jaeger': { target: 'http://localhost:16686', changeOrigin: true, rewrite: (path) => path.replace(/^\/jaeger/, '') },
    },
  },
  worker: { format: 'es' },
  build: {
    // React gets a chunk of its own, so a deploy that only changes the app leaves it cached
    // (assets/ is served immutable; see deploy/nginx). The entry stays assets/index-<hash>.js,
    // which the deploy smoke test looks for.
    rolldownOptions: {
      output: { codeSplitting: { groups: [{ name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ }] } },
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts', 'tests/**/*.test.mjs'],
  },
})
