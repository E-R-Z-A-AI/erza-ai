import fs from 'node:fs';
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { writeBuildStamp } from '../server/src/features/lifecycle/build-stamp.ts';
import { loadConfig } from '../server/src/shared/config.ts';

// In development the page comes from Vite, so the bridge cannot put its token into the HTML. The proxy adds it to
// every /api request instead, reading the file the bridge writes at start.
const bridge = loadConfig();
const readToken = () => {
  try { return fs.readFileSync(path.join(bridge.dataDir, 'token'), 'utf8').trim(); } catch { return ''; }
};

const stamp = (): Plugin => {
  let outDir = '';
  return {
    name: 'erza-build-stamp',
    apply: 'build',
    configResolved: (c) => { outDir = path.resolve(c.root, c.build.outDir); },
    closeBundle: () => writeBuildStamp(outDir, path.resolve(import.meta.dirname, '..'), bridge.git),
  };
};

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react(), tailwindcss(), stamp()],
  build: { outDir: 'dist', emptyOutDir: true },
  server: {
    host: '127.0.0.1',
    port: Number(process.env.ACC_DEV_PORT ?? 5173),
    strictPort: true,
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${bridge.port}`,
        changeOrigin: true,
        configure: (proxy) => proxy.on('proxyReq', (req) => req.setHeader('x-acc-token', readToken())),
      },
    },
  },
});
