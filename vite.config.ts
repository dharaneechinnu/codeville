import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/** The licences of the code editor and the terminal ship next to them. */
const licences: Plugin = {
  name: 'licences',
  generateBundle() {
    const read = (f: string): string => readFileSync(new URL(`./node_modules/${f}`, import.meta.url), 'utf8');
    const source = ['monaco-editor/LICENSE', 'monaco-editor/ThirdPartyNotices.txt', '@xterm/xterm/LICENSE'].map((f) => `==== ${f} ====\n\n${read(f)}`).join('\n\n');
    this.emitFile({ type: 'asset', fileName: 'assets/editor/LICENSES.txt', source });
  },
};

export default defineConfig({
  root: 'src/renderer',
  base: './',
  plugins: [react(), licences],
  build: {
    outDir: '../../dist/renderer',
    emptyOutDir: true,
    target: 'chrome120',
    chunkSizeWarningLimit: 6000,
    // The code editor and the terminal go in a folder of their own: the extension for VS Code leaves it out.
    rollupOptions: {
      output: {
        chunkFileNames: (c) => (c.moduleIds.some((m) => /monaco|xterm/.test(m)) ? 'assets/editor/[name]-[hash].js' : 'assets/[name]-[hash].js'),
        assetFileNames: (a) => (/monaco|terminal|codicon/.test(a.names?.[0] ?? '') ? 'assets/editor/[name]-[hash][extname]' : 'assets/[name]-[hash][extname]'),
      },
    },
  },
  worker: { rollupOptions: { output: { entryFileNames: 'assets/editor/[name]-[hash].js' } } },
  server: { port: 5173, strictPort: true },
});
