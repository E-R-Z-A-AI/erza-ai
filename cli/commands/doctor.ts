import type { CheckResult, LifecycleChecksResponse, VersionStatus } from '../../contracts/api.ts';
import { check, formatChecks, machineProbes, REPO_ROOT, runChecks, savedModelTargets } from '../../server/src/features/lifecycle/local.ts';
import { CliError, EXIT } from '../api.ts';
import type { Command } from '../context.ts';

// With the bridge running, its own checks are the complete ones (models resolved, audit chain, schedules).
export const doctor: Command = async ({ api, emit }) => {
  const { config } = api;
  const base = `http://127.0.0.1:${config.port}`;
  let checks: CheckResult[];
  try {
    const r = await api.get<LifecycleChecksResponse>('/api/lifecycle/checks?fresh=1');
    const v = await api.get<VersionStatus>('/api/lifecycle/version?fresh=1').catch(() => null);
    const version = !v ? [] : v.state === 'same' ? [check('version', 'ERZA version', 'pass', `${v.summary.replace(/\.$/, '')}${v.note ? `; ${v.note}` : ''}`)]
      : [check('version', 'ERZA version', 'warn', v.changes.map((c) => c.text).join('; '), v.dependencies === 'changed' ? 'npm install, then npm run erza -- update' : 'npm run erza -- update')];
    checks = [check('bridge', 'ERZA', 'pass', `running at ${base}`), ...version, ...r.checks];
  } catch (error) {
    if (!(error instanceof CliError)) throw error;
    const running = error.code !== EXIT.notRunning;
    const local = await runChecks({ config, root: REPO_ROOT, ...machineProbes(config), models: savedModelTargets(config), bridge: null, running });
    checks = [running
      ? check('bridge', 'ERZA', 'warn', `answers at ${base} but refused the check: ${error.message}`, 'Restart it: npm run erza -- stop, then npm start')
      : check('bridge', 'ERZA', 'skip', 'not running; start it with npm start'), ...local];
  }
  emit(checks, formatChecks(checks));
  return checks.some((c) => c.state === 'fail') ? EXIT.error : EXIT.ok;
};
