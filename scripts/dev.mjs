// Runs the bridge (restarting on change) and the Vite dev server together; Ctrl+C stops both.
import { spawn } from 'node:child_process';

const children = [
  // The page to open is Vite's, not the bridge's.
  spawn(process.execPath, ['--watch-path=server/src', '--watch-path=contracts', 'server/src/main.ts'], { stdio: 'inherit', env: { ...process.env, ACC_NO_OPEN: '1' } }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--config', 'web/vite.config.ts'], { stdio: 'inherit' }),
];

const stop = () => { for (const child of children) child.kill(); };
for (const child of children) child.on('exit', (code) => { stop(); process.exitCode = code ?? 0; });
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
