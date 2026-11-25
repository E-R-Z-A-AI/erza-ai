// Runs the structured-database suites (the store layer and every repository on it) on PGlite and on a throwaway Postgres in Docker, then removes the container.
// ACC_TEST_POSTGRES_URL already set: that server is used and no container is started. Same for ACC_TEST_MYSQL_URL (the MySQL container uses ACC_TEST_MYSQL_PORT, 3418 by default).
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const image = process.env.ACC_TEST_POSTGRES_IMAGE ?? 'postgres:17-alpine';
const port = process.env.ACC_TEST_POSTGRES_PORT ?? '55432';
const name = `erza-test-postgres-${process.pid}`;
const mysqlName = `erza-test-mysql-${process.pid}`;
const mysqlImage = process.env.ACC_TEST_MYSQL_IMAGE ?? 'mysql:8.4';
const mysqlPort = process.env.ACC_TEST_MYSQL_PORT ?? '3418';
const run = (cmd: string, args: string[], env = process.env) => spawnSync(cmd, args, { stdio: 'inherit', env });
const quiet = (cmd: string, args: string[]) => spawnSync(cmd, args, { stdio: 'ignore' }).status === 0;

let url = process.env.ACC_TEST_POSTGRES_URL;
let started = false;
if (!url) {
  if (!quiet('docker', ['info'])) { console.error('Docker is not running, so the Postgres half cannot run. Start Docker, or set ACC_TEST_POSTGRES_URL.'); process.exit(1); }
  const password = randomBytes(12).toString('hex');
  if (!quiet('docker', ['run', '-d', '--rm', '--name', name, '-e', `POSTGRES_PASSWORD=${password}`, '-p', `127.0.0.1:${port}:5432`, image])) { console.error(`Could not start ${image} on port ${port}.`); process.exit(1); }
  started = true;
  const until = Date.now() + 60_000;
  while (!quiet('docker', ['exec', name, 'pg_isready', '-U', 'postgres']) && Date.now() < until) spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 1000)']);
  url = `postgres://postgres:${password}@127.0.0.1:${port}/postgres`;
}
let mysqlUrl = process.env.ACC_TEST_MYSQL_URL;
let mysqlStarted = false;
if (!mysqlUrl) {
  const pw = randomBytes(12).toString('hex');
  if (!quiet('docker', ['run', '-d', '--rm', '--name', mysqlName, '-e', `MYSQL_ROOT_PASSWORD=${pw}`, '-e', 'MYSQL_DATABASE=erza', '-p', `127.0.0.1:${mysqlPort}:3306`, mysqlImage])) { if (started) quiet('docker', ['rm', '-f', name]); console.error(`Could not start ${mysqlImage} on port ${mysqlPort}.`); process.exit(1); }
  mysqlStarted = true;
  const mysqlUntil = Date.now() + 120_000;
  while (!quiet('docker', ['exec', mysqlName, 'mysqladmin', 'ping', '-h127.0.0.1', '-uroot', `-p${pw}`, '--silent']) && Date.now() < mysqlUntil) spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 1000)']);
  mysqlUrl = `mysql://root:${pw}@127.0.0.1:${mysqlPort}/erza`;
}
const result = run(process.execPath, ['scripts/vitest.mjs', 'run', 'tests/integration/database.test.ts', 'tests/integration/policy-store.test.ts', 'tests/integration/graph.test.ts', 'tests/integration/background.test.ts', 'tests/integration/background-concurrency.test.ts', 'tests/integration/people.test.ts', 'tests/integration/answer-records.test.ts', 'tests/integration/improvement.test.ts', 'tests/integration/workflows.test.ts', 'tests/integration/workflow-types.test.ts', 'tests/integration/workflow-engine-own.test.ts', 'tests/integration/workflow-engine-recovery.test.ts', 'tests/integration/workflow-runs.test.ts', 'tests/integration/workflow-cost.test.ts', 'tests/integration/workflow-notify.test.ts', 'tests/integration/workflow-agent-loop.test.ts', 'tests/integration/workflow-agent-tools.test.ts', 'tests/integration/workflow-tools-run.test.ts', 'tests/integration/workflow-export.test.ts', 'tests/integration/workflow-dynamic.test.ts', 'tests/integration/workflow-dynamic-map.test.ts', 'tests/integration/workflow-dynamic-events.test.ts', 'tests/integration/workflow-p1-server.test.ts', 'tests/integration/workflow-node-controls.test.ts', 'tests/integration/workflow-teams.test.ts', 'tests/integration/workflow-team-routes.test.ts', 'tests/integration/connections-postgres.test.ts', 'tests/integration/connections-mysql.test.ts'], { ...process.env, ACC_TEST_POSTGRES_URL: url, ACC_TEST_MYSQL_URL: mysqlUrl });
if (mysqlStarted) quiet('docker', ['rm', '-f', mysqlName]);
if (started) quiet('docker', ['rm', '-f', name]);
process.exit(result.status ?? 1);
