import path from 'node:path';
import { defineConfig } from 'vite';

// Only the shell is bundled; the server it starts runs from its TypeScript sources on the bundled Node.js.
export default defineConfig({
  root: path.resolve(import.meta.dirname, '..'),
  publicDir: false,
  build: {
    ssr: path.resolve(import.meta.dirname, 'main.ts'),
    outDir: path.resolve(import.meta.dirname, 'dist'),
    emptyOutDir: true,
    target: 'node22',
    rollupOptions: { external: ['electron'], output: { format: 'es', entryFileNames: 'main.js' } },
  },
});
