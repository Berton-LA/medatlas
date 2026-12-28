import { defineConfig, type Plugin } from 'vite';
import { readFileSync } from 'node:fs';
import JSZip from 'jszip';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

const isStandalone = process.env.STANDALONE === '1';

// Build separate local-only and legacy packages.
function geminiLauncher(): Plugin {
  return {
    name: 'medatlas-gemini-launcher',
    apply: 'build',
    async generateBundle() {
      const ospe = new JSZip();
      const launcher = readFileSync(new URL('../../scripts/Start-MedAtlas-OSPE.cmd', import.meta.url), 'utf8');
      ospe.file('Start-MedAtlas-OSPE.cmd', launcher.replace(/\r?\n/g, '\r\n'));
      this.emitFile({type: 'asset', fileName: 'MedAtlas-Local-Windows.zip',
        source: await ospe.generateAsync({type: 'uint8array', compression: 'DEFLATE'})});
      const zip = new JSZip();
      for (const file of ['Start-MedAtlas-Gemini.cmd', 'medatlas-gemini.mjs']) {
        const text = readFileSync(new URL('../../scripts/' + file, import.meta.url), 'utf8');
        zip.file(file, file.endsWith('.cmd') ? text.replace(/\r?\n/g, '\r\n') : text);
      }
      this.emitFile({type: 'asset', fileName: 'MedAtlas-Gemini-Windows.zip',
        source: await zip.generateAsync({type: 'uint8array', compression: 'DEFLATE'})});
    },
  };
}

export default defineConfig({
  base: './',
  plugins: isStandalone ? [react(), viteSingleFile()] : [react(), geminiLauncher()],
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
  define: {
    __APP_COMMIT_SHA__: JSON.stringify(process.env.GITHUB_SHA || 'local-dev'),
  },
  build: {
    outDir: isStandalone ? 'dist-standalone' : 'dist',
    chunkSizeWarningLimit: 1800,
  },
});
