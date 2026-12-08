import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': path.resolve(import.meta.dirname, './src') },
  },
  // The map pages' WebGL stack (MapLibre + deck.gl) is one large chunk, loaded lazily.
  build: { chunkSizeWarningLimit: 2200 },
})
