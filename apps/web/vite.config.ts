import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

const isStandalone = process.env.STANDALONE === '1';

export default defineConfig({
  base: './',
  plugins: isStandalone ? [react(), viteSingleFile()] : [react()],
  build: {
    outDir: isStandalone ? 'dist-standalone' : 'dist',
    chunkSizeWarningLimit: 1800,
  },
});
