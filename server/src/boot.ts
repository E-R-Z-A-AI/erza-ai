// Imported first by the bridge: settings are read as modules load, so a bad value must stop the start here, in one line.
import './load-env.ts';
import { loadConfig } from './shared/config.ts';

try {
  // libuv reads this once, at the pool's first use, so it is set before any module below does asynchronous I/O.
  process.env.UV_THREADPOOL_SIZE = String(loadConfig().agentSandboxThreadpool);
} catch (error) {
  console.error(`ERZA could not start: ${(error as Error).message}. Fix it in .env (or the environment) and start again.`);
  process.exit(1);
}
