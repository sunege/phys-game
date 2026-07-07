/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import { fileURLToPath, URL } from 'node:url'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { pePlugin } from './scripts/vite-plugin-pe'

// https://vite.dev/config/
export default defineConfig({
  // pePlugin is dev-only (apply:'serve') — it bridges the editor GUI to tools/pe.
  plugins: [react(), tailwindcss(), pePlugin()],
  // Recharts is a large but core dependency (always-visible graphs); the default
  // 500 kB warning is expected here.
  build: { chunkSizeWarningLimit: 800 },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    // The editor solvability sweeps run the real engine over a grid and are
    // genuinely heavy; the 5s default flakes under parallel load.
    testTimeout: 20000,
  },
})
