import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  // satellite.js re-exports a WebAssembly build whose worker uses top-level await,
  // which Vite cannot bundle as a classic (iife) worker. ES workers handle it.
  worker: { format: 'es' },
  build: {
    // Three.js alone is about 500 kB minified; that is expected here.
    chunkSizeWarningLimit: 800,
  },
});
