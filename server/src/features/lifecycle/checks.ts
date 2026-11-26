import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import type { AuditChain, CheckResult, ModelAdapter, ModelCategory } from '../../../../contracts/api.ts';
import { BUNDLED_KIT_DIR, type Config } from '../../shared/config.ts';
import { isLocal } from '../../shared/place.ts';
import { sandboxProblem } from '../../shared/docker.ts';
import { boundarySummary, dataBoundary, type BoundaryProvider } from './data-boundary.ts';
import { tally } from './backup.ts';
import { DATA_FORMAT, readDataFormat, writable } from './data-folder.ts';
import { check, prerequisiteChecks, type Run } from './prerequisites.ts';

export interface ModelTarget { category: ModelCategory; adapter: ModelAdapter | null; url: string; model: string; enabled: boolean; viaProvider?: boolean }
export interface Bridge { audit: () => AuditChain; scheduleProblems: () => string[] }

export interface CheckEnv {
  config: Config;
  root: string;
  run: Run;
  get: (url: string) => Promise<{ status: number; body: string } | null>;
  portFree: (host: string, port: number) => Promise<boolean>;
  freeBytes: (dir: string) => number | null;
  models: ModelTarget[];
  providers?: BoundaryProvider[];
  // Present when the checks run inside the bridge, or the CLI found it running.
  bridge: Bridge | null;
  running: boolean;
}

const newest = (dir: string): number => {
  let latest = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    latest = Math.max(latest, e.isDirectory() ? newest(full) : fs.statSync(full).mtimeMs);
  }
  return latest;
};

export function buildState(root: string, webDist: string): 'missing' | 'stale' | 'fresh' {
  const built = path.join(webDist, 'index.html');
  if (!fs.existsSync(built)) return 'missing';
  // The installed app ships the page built, without its sources.
  if (!fs.existsSync(path.join(root, 'web', 'src'))) return 'fresh';
  const sources = Math.max(newest(path.join(root, 'web', 'src')), ...['web/index.html', 'web/vite.config.ts', 'contracts/api.ts'].map((f) => { try { return fs.statSync(path.join(root, f)).mtimeMs; } catch { return 0; } }));
  return fs.statSync(built).mtimeMs >= sources ? 'fresh' : 'stale';
}

const KNOWN_FAMILIES = /^ACC_(MODEL|SERVICE)_/;

export function envFileCheck(root: string): CheckResult {
  const file = path.join(root, '.env');
  if (!fs.existsSync(file)) return check('env-file', 'Settings file', 'warn', 'no .env, so every setting is at its default', 'Run npm run setup to create .env from .env.example');
  let known = new Set<string>();
  try { known = new Set([...fs.readFileSync(path.join(root, '.env.example'), 'utf8').matchAll(/^#?\s*(ACC_[A-Z0-9_]+)=/gm)].map((m) => m[1])); } catch { /* no example to compare with */ }
  const unknown = Object.keys(parseEnv(fs.readFileSync(file, 'utf8'))).filter((k) => k.startsWith('ACC_') && known.size && !known.has(k) && !KNOWN_FAMILIES.test(k));
  return unknown.length
    ? check('env-file', 'Settings file', 'warn', `.env names settings ERZA does not know: ${unknown.join(', ')}`, 'Check the spelling against .env.example')
    : check('env-file', 'Settings file', 'pass', file);
}

function dataChecks(config: Config, freeBytes: CheckEnv['freeBytes']): CheckResult[] {
  const dir = config.dataDir;
  if (!fs.existsSync(dir)) return [check('data-folder', 'Data folder', 'pass', `${dir} (created at the first start)`)];
  const denied = writable(dir);
  const format = readDataFormat(dir);
  const free = freeBytes(dir);
  const gb = (n: number) => `${(n / 1e9).toFixed(1)} GB`;
  return [
    denied ? check('data-folder', 'Data folder', 'fail', `${dir} is not writable (${denied})`, 'Fix its permissions, or move the data folder to another folder (ACC_DATA_DIR)') : check('data-folder', 'Data folder', 'pass', dir),
    format !== null && format > DATA_FORMAT
      ? check('data-format', 'Data format', 'fail', `written by a newer ERZA (format ${format}, this one reads ${DATA_FORMAT})`, 'Update ERZA (git pull, then npm run setup)')
      : check('data-format', 'Data format', 'pass', format === null ? 'not stamped yet; the next start stamps it' : `format ${format}`),
    free === null ? check('disk', 'Free disk space', 'skip', 'could not be read')
      : free < config.doctorMinFreeBytes ? check('disk', 'Free disk space', 'warn', `${gb(free)} free where the data folder is`, 'Free some space, or move the data folder (ACC_DATA_DIR) to a larger disk')
        : check('disk', 'Free disk space', 'pass', `${gb(free)} free`),
    fs.existsSync(config.restoreDir)
      ? check('restore-points', 'Restore points', 'pass', `${(tally(config.restoreDir).bytes / 1e6).toFixed(1)} MB in ${config.restoreDir}, pruned at ${gb(config.restoreStoreBytes)}`)
      : check('restore-points', 'Restore points', 'pass', 'none taken yet'),
  ];
}

async function modelChecks(env: CheckEnv): Promise<CheckResult[]> {
  return Promise.all(env.models.map(async (m): Promise<CheckResult> => {
    const id = `model-${m.category}`;
    const label = `Model service: ${m.category}`;
    if (m.viaProvider) return check(id, label, 'skip', 'uses a provider set in the app; checked while ERZA runs');
    if (!m.adapter || !m.url) return check(id, label, 'skip', 'not set up', 'Optional: set it up under Models in the app');
    if (!m.enabled) return check(id, label, 'skip', 'turned off');
    if (!isLocal(m.url)) return check(id, label, 'skip', `cloud service at ${new URL(m.url).host}; tested from the Models screen, never from here`);
    if (m.adapter !== 'ollama') {
      const r = await env.get(m.url);
      return r ? check(id, label, 'pass', `${m.url} answers`) : check(id, label, 'fail', `${m.url} does not answer`, 'Start that service, or add it to the services npm start runs (ACC_SERVICES)');
    }
    const r = await env.get(`${m.url.replace(/\/+$/, '')}/api/tags`);
    if (!r) return check(id, label, 'fail', `Ollama does not answer at ${m.url}`, 'Start the Ollama app; ERZA starts it by itself only for a Chat model on Ollama');
    let names: string[] = [];
    try { names = ((JSON.parse(r.body) as { models?: { name: string }[] }).models ?? []).map((x) => x.name); } catch { /* answered, but not with a model list */ }
    if (!m.model) return check(id, label, 'warn', 'no model chosen', 'Choose one under Models in the app');
    return names.includes(m.model) || names.includes(`${m.model}:latest`)
      ? check(id, label, 'pass', `${m.model} is present in Ollama`)
      : check(id, label, 'fail', `${m.model} is not pulled in Ollama`, `ollama pull ${m.model}`);
  }));
}

async function serviceChecks(env: CheckEnv): Promise<CheckResult[]> {
  const left = [
    ...env.config.skippedServices.map((s) => check(`service-${s.name}`, `Managed service: ${s.name}`, 'warn', `skipped: ${s.reason}`, 'Fix it in .env, then restart ERZA')),
  ];
  return Promise.all([...left, ...env.config.services.map(async (s) => {
    const up = await env.get(s.healthUrl);
    const id = `service-${s.name}`;
    if (up) return check(id, `Managed service: ${s.name}`, 'pass', `answers at ${s.healthUrl}`);
    return env.running
      ? check(id, `Managed service: ${s.name}`, 'warn', `does not answer at ${s.healthUrl}`, 'Look at the npm start window for its messages, or check its settings in .env')
      : check(id, `Managed service: ${s.name}`, 'skip', 'npm start starts it');
  })]);
}

function boundaryCheck(env: CheckEnv): CheckResult {
  const report = dataBoundary(env.config, env.models, env.providers ?? []);
  const detail = `${boundarySummary(report)}${report.guard.on ? '' : '; the data guard is off'}`;
  return report.services.length && !report.guard.on
    ? check('data-boundary', 'Data leaving this computer', 'warn', detail, 'Turn on the data guard to stop a chat that has seen a secret from sending it out (ACC_DATA_GUARD=1)')
    : check('data-boundary', 'Data leaving this computer', 'pass', detail);
}

export async function sandboxCheck(config: Config, problem: (c: Config) => Promise<string | null> = sandboxProblem): Promise<CheckResult> {
  const label = 'Executor sandbox';
  if (config.executorSandbox !== 'docker') return check('sandbox', label, 'skip', 'off (ACC_EXECUTOR_SANDBOX=none); unattended runs that write are refused', 'Turn on the Docker sandbox to let them run in a container (ACC_EXECUTOR_SANDBOX=docker)');
  const why = await problem(config);
  return why ? check('sandbox', label, 'warn', why, `Start Docker Desktop yourself, then docker pull ${config.executorSandboxImage}`)
    : check('sandbox', label, 'pass', `docker is reachable and ${config.executorSandboxImage} is present; network ${config.executorSandboxNetwork}`);
}

function bridgeChecks(bridge: Bridge | null): CheckResult[] {
  if (!bridge) return [];
  const chain = bridge.audit();
  const problems = bridge.scheduleProblems();
  return [
    chain.ok ? check('audit', 'Activity log', 'pass', `${chain.rows} entries, chain intact${chain.anchored === 'rotated' ? ' (older entries rotated away)' : ''}`)
      : check('audit', 'Activity log', 'warn', `the chain breaks at entry ${chain.firstBrokenSeq}: ${chain.problem}`, 'Open Activity in the app; a broken chain means the log was edited or cut'),
    problems.length ? check('schedules', 'Schedules', 'warn', problems.join(' '), 'Open Schedules in the app and turn them back on once fixed')
      : check('schedules', 'Schedules', 'pass', 'none needs attention'),
  ];
}

export async function runChecks(env: CheckEnv): Promise<CheckResult[]> {
  const { config } = env;
  const [prereqs, port, models, services] = await Promise.all([
    prerequisiteChecks(config, env.root, env.run),
    env.running ? check('port', 'Port', 'pass', `ERZA answers on ${config.port}`)
      : env.portFree(config.host, config.port).then((free) => free ? check('port', 'Port', 'pass', `${config.port} is free`)
        : check('port', 'Port', 'fail', `${config.port} is used by another program`, 'Stop that program, or choose a free port (ACC_PORT in .env)')),
    modelChecks(env),
    serviceChecks(env),
  ]);
  const build = buildState(env.root, config.webDist);
  return [
    ...prereqs,
    envFileCheck(env.root),
    port,
    ...dataChecks(config, env.freeBytes),
    build === 'fresh' ? check('build', 'Web app build', 'pass', 'up to date')
      : check('build', 'Web app build', build === 'missing' ? 'fail' : 'warn', build === 'missing' ? 'not built yet' : 'older than its sources', 'npm run build (npm run setup does it too)'),
    fs.existsSync(config.kitDir) ? check('kit', 'Agent Harness Kit', 'pass', config.kitDir)
      : check('kit', 'Agent Harness Kit', 'warn', `${config.kitDir} is missing; installing the kit into a repository needs it`, config.kitDir === BUNDLED_KIT_DIR ? 'The kit comes with ERZA: restore vendor/agent-harness-kit from git' : 'Point the kit folder setting at a kit checkout, or unset it to use the kit built into ERZA (ACC_KIT_DIR)'),
    ...models,
    ...services,
    boundaryCheck(env),
    await sandboxCheck(config),
    ...bridgeChecks(env.bridge),
  ];
}
