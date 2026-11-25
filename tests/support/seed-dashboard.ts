import path from 'node:path';
import { seedDashboardHistory } from './dashboard-history.ts';

// node tests/support/seed-dashboard.ts <data folder> [days] [sessions per weekday] [readings]
const [dir, days, perDay, readings] = process.argv.slice(2);
if (!dir) { console.error('Usage: node tests/support/seed-dashboard.ts <data folder> [days] [sessions per weekday] [readings]'); process.exit(1); }
const started = Date.now();
const seeded = seedDashboardHistory(path.resolve(dir), { days: days ? Number(days) : undefined, perDay: perDay ? Number(perDay) : undefined, readings: readings === 'readings' });
console.log(JSON.stringify({ ...seeded, ms: Date.now() - started }, null, 2));
