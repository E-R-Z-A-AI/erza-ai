import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp, createServices } from './app.ts';
import { DATA_FORMAT, readDataFormat } from './features/lifecycle/index.ts';
import { createProviders } from './features/sessions/index.ts';
import { ENVIRONMENT } from './load-env.ts';
import { loadConfig, type Config } from './shared/config.ts';
import { Store } from './shared/store.ts';

// npm start --check: every module loads, the settings parse and the services are built, without listening and without
// writing to the data folder: the services are built over an empty scratch folder, and the real one is only read.
export function checkStart(config: Config): string {
  const format = readDataFormat(config.dataDir);
  if (format !== null && format > DATA_FORMAT) throw new Error(`the data folder ${config.dataDir} was written by a newer ERZA (data format ${format}; this code reads up to ${DATA_FORMAT})`);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-check-'));
  try {
    const env = { ...process.env, ACC_DATA_DIR: scratch };
    const checked = loadConfig(env);
    const services = createServices(checked, new Store(scratch), createProviders(checked), ENVIRONMENT, { ...env });
    createApp({ ...services, token: 'check', toolchain: () => Promise.reject(new Error('not served in a check')) });
    return `ERZA starts: settings read, ${Object.keys(services).length} services built, data format ${format ?? 'not stamped yet'}.`;
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}
