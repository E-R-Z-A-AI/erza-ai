import path from 'node:path';
import { defineConfig } from 'vite';

// The update helper runs on a copy of node.exe outside the app folder, so it is one file that imports no package.
export default defineConfig({
  root: path.resolve(import.meta.dirname, '..'),
  publicDir: false,
  build: {
    ssr: path.resolve(import.meta.dirname, 'updates', 'helper.ts'),
    outDir: path.resolve(import.meta.dirname, 'dist'),
    emptyOutDir: false,
    target: 'node22',
    rollupOptions: { treeshake: { moduleSideEffects: 'no-external' }, output: { format: 'es', entryFileNames: 'update-helper.js' } },
  },
});
