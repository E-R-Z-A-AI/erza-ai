import { BrowserLog } from '../../../server/src/features/browser/action-log.ts';
import { BrowserSessions } from '../../../server/src/features/browser/sessions.ts';
import { loadConfig } from '../../../server/src/shared/config.ts';
import { DatabaseProviders } from '../../../server/src/shared/infrastructure/database/index.ts';

// Opens one browser session in a data folder, says where, and waits to be killed like a crashing ERZA.
const [dataDir, channel] = process.argv.slice(2) as [string, string];
const config = loadConfig({ ACC_DATA_DIR: dataDir, ACC_PORT: '4598', ACC_BROWSER_ENABLED: '1', ACC_BROWSER_CHANNEL: channel });
const sessions = new BrowserSessions({
  config, log: new BrowserLog(new DatabaseProviders({ dataDir, databaseUrl: '', databaseMaxConnections: 2 })), audit: () => {}, changed: () => {},
  privateHosts: () => [], policy: async () => ({ refusal: null, refuse: () => null }), ask: () => ({ approvalId: null, decision: Promise.resolve({ allow: false, reason: 'no' }) }),
});
const b = await sessions.start('p1', { kind: 'session', id: 's1' });
process.stdout.write(`${JSON.stringify({ id: b.id, pid: b.pid, dir: b.dir })}\n`);
setInterval(() => {}, 60_000);
