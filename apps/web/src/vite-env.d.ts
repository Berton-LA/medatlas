/// <reference types="vite/client" />

declare module 'pdfjs-dist/build/pdf.worker.min.mjs' {
  const workerModule: Record<string, unknown>;
  export default workerModule;
}
declare const __APP_COMMIT_SHA__: string;
