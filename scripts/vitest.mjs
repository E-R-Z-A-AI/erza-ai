// Runs Vitest from the folder's canonical path. A shell opened at "e:\" hands Node a lower-case drive, Vitest then
// loads its own module twice under two spellings, and every test file fails with "failed to find the current suite".
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const cwd = fs.realpathSync.native(process.cwd());
const vitest = path.join(cwd, 'node_modules', 'vitest', 'vitest.mjs');
const run = spawnSync(process.execPath, [vitest, ...process.argv.slice(2)], { cwd, stdio: 'inherit' });
process.exit(run.status ?? 1);
