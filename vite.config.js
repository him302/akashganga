import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  assetsInclude: ['**/*.glb'],
  build: {
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        moon: resolve(__dirname, 'moon.html'),
      },
    },
  },
});
