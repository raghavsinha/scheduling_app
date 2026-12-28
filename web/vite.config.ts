import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': here('./src'), '@client': here('../client/index.ts') },
    // The shared client (../client) imports openapi-fetch; use this package's copy.
    dedupe: ['openapi-fetch'],
  },
  // Local development: /api goes to the local API server (npm run dev in the repo root), so no CORS.
  server: { port: 5173, proxy: { '/api': { target: 'http://127.0.0.1:3000', rewrite: (p) => p.replace(/^\/api/, '') } } },
  // Journeys sign several people in and out; under a full parallel run they can pass 5 s.
  test: { environment: 'jsdom', globals: true, setupFiles: ['./src/test/setup.ts'], css: false, testTimeout: 15_000 },
});
