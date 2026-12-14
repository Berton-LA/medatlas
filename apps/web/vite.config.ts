import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

const isStandalone = process.env.STANDALONE === '1';

export default defineConfig({
  base: './',
  plugins: isStandalone ? [react(), viteSingleFile()] : [react()],
  server: {
    proxy: {
      '/local-ollama': {
        target: 'http://127.0.0.1:11434',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/local-ollama/, ''),
      },
    },
  },
  preview: {
    proxy: {
      '/local-ollama': {
        target: 'http://127.0.0.1:11434',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/local-ollama/, ''),
      },
    },
  },
  build: {
    outDir: isStandalone ? 'dist-standalone' : 'dist',
    chunkSizeWarningLimit: 1800,
  },
});
