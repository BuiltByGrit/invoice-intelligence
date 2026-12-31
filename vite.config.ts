import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  build: { target: 'es2023', assetsInlineLimit: 0, chunkSizeWarningLimit: 700 },
  // The API runs in `npm run dev:worker`.
  server: { proxy: { '/api': { target: 'http://localhost:8787', headers: { origin: 'http://localhost:8787' } } } },
});
