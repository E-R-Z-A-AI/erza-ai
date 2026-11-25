// npm run setup: what a first start needs, checked and prepared. Safe to run again at any time.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { buildState, formatChecks, machineProbes, prerequisiteChecks, REPO_ROOT } from '../server/src/features/lifecycle/index.ts';
import { loadConfig } from '../server/src/shared/config.ts';
import { ENV_FILE, loadEnvFile } from '../server/src/shared/env-file.ts';

console.log('ERZA setup\n');

const example = path.join(REPO_ROOT, '.env.example');
if (fs.existsSync(ENV_FILE)) console.log(`Settings: kept your ${ENV_FILE}.`);
else {
  fs.copyFileSync(example, ENV_FILE, fs.constants.COPYFILE_EXCL);
  console.log(`Settings: created ${ENV_FILE} from .env.example. Every line in it is optional; open it to change a setting.`);
}
loadEnvFile(ENV_FILE);

let config: ReturnType<typeof loadConfig>;
try { config = loadConfig(); } catch (error) {
  console.error(`\nA setting is not valid: ${(error as Error).message}. Fix it in .env and run npm run setup again.`);
  process.exit(1);
}

console.log('\nPrerequisites');
const checks = await prerequisiteChecks(config, REPO_ROOT, machineProbes(config).run);
console.log(formatChecks(checks));

console.log('\nWeb app');
const build = buildState(REPO_ROOT, config.webDist);
if (build === 'fresh') console.log('Already built and up to date.');
else if (!fs.existsSync(path.join(REPO_ROOT, 'node_modules', 'vite'))) {
  console.error('Dependencies are not installed. Run npm install, then npm run setup again.');
  process.exit(1);
} else {
  console.log(build === 'missing' ? 'Building it for the first time...' : 'Its sources changed; building it again...');
  const r = spawnSync(process.execPath, [path.join('node_modules', 'vite', 'bin', 'vite.js'), 'build', '--config', 'web/vite.config.ts', '--logLevel', 'warn'], { cwd: REPO_ROOT, stdio: 'inherit' });
  if (r.status !== 0) { console.error('The build failed; the messages above say why.'); process.exit(1); }
  console.log('Built.');
}

const failed = checks.filter((c) => c.state === 'fail');
console.log(failed.length
  ? `\n${failed.length} prerequisite${failed.length === 1 ? ' is' : 's are'} missing; install ${failed.length === 1 ? 'it' : 'them'} as shown above, then run npm run setup again.`
  : '\nReady. Start ERZA with: npm start   (health report any time: npm run erza -- doctor)');
process.exitCode = failed.length ? 1 : 0;
